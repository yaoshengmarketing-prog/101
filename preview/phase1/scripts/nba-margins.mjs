const sum = points => points.reduce((total, score) => total + score, 0);

function fullMargins(games) {
  const home = Array(6).fill(0), away = Array(6).fill(0);
  for (const {periods:[visitor,host]} of games) {
    const diff = sum(host) - sum(visitor);
    if (!diff) continue;
    const band = Math.min(5, Math.floor((Math.abs(diff) - 1) / 5));
    (diff > 0 ? home : away)[band]++;
  }
  return {sample:sum(home) + sum(away),home,away};
}

function teamMargins(games) {
  const quarters = Array.from({length:4}, () => [0,0,0]);
  for (const {periods:[away,home]} of games) {
    for (const [quarter,counts] of quarters.entries()) {
      const diff = home[quarter] - away[quarter];
      counts[diff > 2 ? 0 : diff < -2 ? 1 : 2]++;
    }
  }
  return {sample:games.length,quarters,full:fullMargins(games),recent:fullMargins(games.slice(0,10))};
}

export async function captureNbaMargins(games, asOf, seasonOf, loadArchive) {
  const now = Date.parse(asOf);
  const eligible = games.filter(game => game.pregame?.locked === false && game.status === 'scheduled' &&
    game.timeValid !== false && Date.parse(game.start) > now && game.away.key && game.home.key);
  for (const [season,fixtures] of Map.groupBy(eligible, game => seasonOf(game.start))) {
    const archive = await loadArchive(season);
    if (!archive || !(Date.parse(archive.updatedAt) <= now)) continue;
    const history = Object.values(archive.games).filter(game => Date.parse(game.start) < now)
      .sort((a,b) => Date.parse(b.start) - Date.parse(a.start));
    const byTeam = new Map();
    for (const game of fixtures) {
      if (Date.parse(game.pregame.nbaMargins?.stamp) > Date.parse(archive.updatedAt)) continue;
      const teams = [game.away.key,game.home.key].map(key => {
        if (!byTeam.has(key)) byTeam.set(key,teamMargins(history.filter(row => row.teams.includes(key))));
        return byTeam.get(key);
      });
      game.pregame.nbaMargins = {stamp:archive.updatedAt,teams};
    }
  }
}
