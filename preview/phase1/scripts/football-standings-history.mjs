// Scores use home, away order here, as in football-history. Other game objects use away, home.
const pair = values => Array.isArray(values) && values.length === 2 && values.every(value => Number.isInteger(value) && value >= 0);
const matches = (a,b) => a?.teams?.length === 2 && a.teams.every((team,i) => team === b.teams[i]) &&
  pair(a.score) && a.score.every((goal,i) => goal === b.score[i]);

export function rememberStandingGame(history, league, game, {datesOnly = false} = {}) {
  if (!/^\d+$/.test(game.espnId ?? game.id ?? '') || game.status !== 'final' ||
      !Number.isFinite(Date.parse(game.start)) || game.extended) return false;
  const teams = [game.home?.id,game.away?.id].map(id => String(id ?? ''));
  if (teams.some(id => !/^\d+$/.test(id)) || teams[0] === teams[1] || !pair(game.score)) return false;
  if (league.europe && game.stage !== 'league-phase' ||
      league.id === 'aus.1' && /final|playoff|knockout/i.test(game.stage ?? '')) return false;
  const key = league.id + '/' + (game.espnId ?? game.id);
  const score = [...game.score].reverse();
  const equivalent = matches(history[key],{teams,score});
  if (datesOnly && !equivalent) return false;
  const previous = equivalent ? history[key] : {};
  const next = {...previous,teams,score,start:game.start, ...(game.stage ? {stage:game.stage} : {}),
    ...(Number.isFinite(Date.parse(game.endedAt)) ? {endedAt:game.endedAt} : {})};
  const half = game.periodScores?.firstHalf;
  if (pair(half) && half.every((goals,i) => goals <= game.score[i])) next.half = [...half].reverse();
  history[key] = next;
  return true;
}
