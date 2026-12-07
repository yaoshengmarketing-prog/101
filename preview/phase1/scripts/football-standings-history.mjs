// Scores use home, away order here, as in football-history. Other game objects use away, home.
const pair = values => Array.isArray(values) && values.length === 2 && values.every(value => Number.isInteger(value) && value >= 0);
const matches = (a,b) => a?.teams?.length === 2 && a.teams.every((team,i) => team === b.teams[i]) &&
  pair(a.score) && a.score.every((goal,i) => goal === b.score[i]);

export const standingsStage = (league, stage) =>
  league.europe ? stage === 'league-phase' : !stage || stage === 'regular-season';

export function rememberStandingGame(history, league, game, {datesOnly = false} = {}) {
  if (!/^\d+$/.test(game.espnId ?? game.id ?? '') || game.status !== 'final' ||
      !Number.isFinite(Date.parse(game.start)) || game.extended) return false;
  const teams = [game.home?.id,game.away?.id].map(id => String(id ?? ''));
  if (teams.some(id => !/^\d+$/.test(id)) || teams[0] === teams[1] || !pair(game.score)) return false;
  if (!standingsStage(league,game.stage)) return false;
  const key = league.id + '/' + (game.espnId ?? game.id);
  const score = [...game.score].reverse();
  const prior = history[key];
  const equivalent = matches(prior,{teams,score});
  if (datesOnly && !equivalent) return false;
  const sameTeams = prior?.teams?.every((team,i) => team === teams[i]);
  const next = {...(sameTeams ? prior : {}),teams,score,
    start:Date.parse(prior?.start) === Date.parse(game.start) ? prior.start : game.start,
    ...(game.stage ? {stage:game.stage} : {})};
  if (!equivalent) {
    if (next.half?.some((goals,i) => goals > score[i])) delete next.half;
    if (next.firstGoal && !score[teams.indexOf(next.firstGoal)]) delete next.firstGoal;
    delete next.retryAfter;
  }
  if (!next.endedAt && Number.isFinite(Date.parse(game.endedAt))) next.endedAt = game.endedAt;
  const half = game.periodScores?.firstHalf;
  if ((!equivalent || !next.half) && pair(half) && half.every((goals,i) => goals <= game.score[i])) {
    next.half = [...half].reverse();
  }
  history[key] = next;
  return true;
}
