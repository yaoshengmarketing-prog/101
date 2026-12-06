import { espnGames, espnSite } from './sports.mjs';

const pair = value => Array.isArray(value) && value.length === 2 && value.every(n => Number.isInteger(n) && n >= 0);

export function nflMarketWeekUrl(season,week) {
  return `${espnSite}/football/nfl/scoreboard?dates=${season}&seasontype=2&week=${week}&limit=100`;
}

export function nflMarketWeek(payload,league,season,week) {
  if (Number(payload?.season?.year) !== season || Number(payload?.season?.type) !== 2 ||
      Number(payload?.week?.number) !== week) throw new Error('NFL 例行賽週次不符');
  return espnGames(payload,league).filter(game => game.status === 'final' && game.season === season);
}

export function nflMarketForm(games,team,start) {
  const unique = new Map(games.map(game => [game.id,game]));
  return [...unique.values()].flatMap(game => {
    if (game.status !== 'final' || Date.parse(game.start) >= Date.parse(start) ||
        game.endedAt && Date.parse(game.endedAt) >= Date.parse(start)) return [];
    const side = [game.away.key,game.home.key].indexOf(team);
    if (side === -1) return [];
    const {quarters,overtime} = game.nflPeriods ?? {};
    if (!pair(game.score) || quarters?.length !== 4 || !quarters.every(pair) ||
        (game.nflPeriod > 4 || overtime) && !pair(overtime)) return [];
    if (!game.score.every((total,i) => quarters.reduce((sum,row) => sum + row[i],overtime?.[i] ?? 0) === total)) return [];
    const order = scores => side ? scores.toReversed() : scores;
    return [{first:order(quarters[0]),half:order(quarters[0].map((n,i) => n + quarters[1][i])),
      points:game.score[side]}];
  });
}
