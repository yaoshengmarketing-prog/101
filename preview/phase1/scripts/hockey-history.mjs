import { easternDay, shift } from './sports.mjs';
import { gameKey, same, teamName } from './hockey.mjs';

const sum = pairs => pairs.reduce(([a,b],[x,y]) => [a+x,b+y],[0,0]);
const tally = (values,labels,group) => values.reduce((counts,value) => {
  counts[group(value)]++;
  return counts;
},Object.fromEntries(labels.map(label => [label,0])));
const average = values => values.length ? Number((values.reduce((a,b) => a+b,0)/values.length).toFixed(2)) : null;
const matchHistoryGame = (game,checks) => {
  const exact = checks.get(gameKey(game));
  if (exact) return exact;
  // ESPN 可能更新實際開球時間。隊伍方向、美東日與半小時窗都一致時才採用唯一核對場。
  const matches = [...checks.values()].filter(row => same(row.teams,game.teams) &&
    easternDay(row.start) === easternDay(game.start) && Math.abs(Date.parse(row.start)-Date.parse(game.start)) <= 30*60_000);
  return matches.length === 1 ? matches[0] : null;
};


export function verifiedHistoryGame(espn, official) {
  if (espn?.status !== 'final' || official?.status !== 'final' || !espn.score ||
      !same(espn.score,official.score) || espn.finish !== official.finish ||
      ![2,3].includes(espn.stage) || espn.stage !== official.stage) return null;
  const {start,teams,score,finish} = espn;
  const extra = finish !== 'regulation';
  const [away,home] = score;
  if (away === home || extra && Math.abs(away-home) !== 1) return null;
  const regulation = extra ? [Math.min(away,home),Math.min(away,home)] : score;
  const periods = espn.periods?.length === 3 && espn.periods.every(Boolean) &&
    same(sum(espn.periods),regulation) ? espn.periods : null;
  return {id:official.id,start,teams,score,finish,zone:official.zone,stage:official.stage,regulation:periods ? regulation : null,
    ...(periods ? {periods} : {})};
}

export async function collectSeasonHistory({seasonStart,firstEastern,previous,primaryGames,officialGames,loadEspn,loadOfficial}) {
  const prior = previous?.seasonStart === seasonStart ? previous : null;
  const checked = new Set(prior?.checked ?? []);
  const archive = new Map((prior?.games ?? []).map(game => [game.id,game]));
  const needed = [];
  for (let date = seasonStart; date < firstEastern; date = shift(date,1)) {
    if (!checked.has(date)) needed.push(date);
  }
  const weeks = [];
  for (const date of needed) {
    if (!weeks.length || date >= shift(weeks.at(-1),7)) weeks.push(date);
  }
  const [boards,official] = await Promise.all([
    loadEspn(needed),Promise.all(weeks.map(loadOfficial)),
  ]);
  const covered = new Set(official.flatMap(source => source.data?.dates ?? []));
  const officialByDate = Map.groupBy([...official.flatMap(source => source.data?.games ?? []),...officialGames],
    game => easternDay(game.start));
  needed.forEach((date,i) => {
    if (!covered.has(date) || !boards[i].data) return;
    const checks = new Map((officialByDate.get(date) ?? []).filter(row => row.status === 'final')
      .map(row => [gameKey(row),row]));
    // 只鎖定雙方已對全的日期，漏掉的日期下一輪可再補。
    const completed = new Set();
    for (const game of boards[i].data) {
      if (![2,3].includes(game.stage) || !['final','postponed','cancelled','abandoned'].includes(game.status)) {
        if ([2,3].includes(game.stage)) return;
        continue;
      }
      const row = verifiedHistoryGame(game,matchHistoryGame(game,checks));
      if (row) {
        archive.set(row.id,{...archive.get(row.id),...row});
        completed.add(row.id);
      }
    }
    if ([...checks.values()].filter(row => [2,3].includes(row.stage)).every(row => completed.has(row.id)) &&
        boards[i].data.filter(game => game.status === 'final' && [2,3].includes(game.stage)).length === completed.size) checked.add(date);
  });
  const checks = new Map(officialGames.map(row => [gameKey(row),row]));
  for (const game of primaryGames) {
    const row = verifiedHistoryGame(game,matchHistoryGame(game,checks));
    if (row) archive.set(row.id,{...archive.get(row.id),...row});
  }
  return {schema:1,seasonStart,checked:[...checked].sort(),
    games:[...archive.values()].sort((a,b) => a.start.localeCompare(b.start) || a.id-b.id)};
}

const relative = (score,i) => [score[i],score[1-i]];
const goalMeans = pairs => ({count:pairs.length,scored:average(pairs.map(pair => pair[0])),allowed:average(pairs.map(pair => pair[1]))});
const outcome = ([scored,allowed]) => scored > allowed ? 'wins' : scored < allowed ? 'losses' : 'draws';
const totalBucket = value => value <= 4 ? '0–4' : value >= 8 ? '8 以上' : String(value);
const spreadBucket = ([scored,allowed]) => {
  const margin = Math.abs(scored-allowed);
  return margin >= 4 ? '4 以上' : String(margin);
};
function scoped(pairs,locations) {
  const totals = pairs.map(([scored,allowed]) => scored+allowed);
  const both = pairs.filter(([scored,allowed]) => scored > 0 && allowed > 0).length;
  const top = Array.from(Map.groupBy(pairs,score => score.join(' : ')),
    ([score,games]) => [score,games.length]).sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0])).slice(0,3);
  const record = tally(pairs,['wins','draws','losses'],outcome);
  const sides = [0,1].map(side => {
    const split = pairs.filter((_,i) => locations[i] === side);
    return {...goalMeans(split), goalMargins:split.map(([scored,allowed]) => scored - allowed),
      margins:tally(split,['0','1','2','3','4 以上'],spreadBucket)};
  });
  return {count:pairs.length,record,both,goalTotals:totals,odd:totals.filter(total => total % 2).length,
    totals:tally(totals,['0–4','5','6','7','8 以上'],totalBucket),top,sides};
}

function seasonForm(games,team) {
  const byTeam = games.filter(game => game.teams.includes(team)).map(game => ({game,i:game.teams.indexOf(team)}));
  if (!byTeam.length) return null;
  const regulation = byTeam.filter(({game}) => game.regulation);
  const complete = regulation.filter(({game}) => game.periods);
  const periods = [0,1,2].map(p => {
    const score = complete.map(({game,i}) => relative(game.periods[p],i));
    const cumulative = complete.map(({game,i}) => relative(sum(game.periods.slice(0,p+1)),i));
    return {...goalMeans(score), combined:average(score.map(([scored,allowed]) => scored + allowed)),
      result:tally(score,['wins','draws','losses'],outcome),
      sides:[0,1].map(side => goalMeans(score.filter((_,i) => complete[i].i === side))),
      atEnd:tally(cumulative,['wins','draws','losses'],outcome)};
  });
  const perGame = stats => byTeam.flatMap(({game,i}) => Number.isFinite(game.stats?.[stats]?.[i]) ? [game.stats[stats][i]] : []);
  const performance = Object.fromEntries(['shots','penaltyMinutes','powerPlayGoals','faceoffs'].map(stat => {
    const values = perGame(stat);
    return [stat,{count:values.length,average:average(values)}];
  }));
  return {
    final:scoped(byTeam.map(({game,i}) => relative(game.score,i)),byTeam.map(({i}) => i)),
    regulation:scoped(regulation.map(({game,i}) => relative(game.regulation,i)),regulation.map(({i}) => i)),
    periods, performance,
    overtime:byTeam.filter(({game}) => game.finish !== 'regulation').length,
    shootout:byTeam.filter(({game}) => game.finish === 'shootout').length
  };
}

const compact = ({id,start,teams,score,finish,regulation}) => ({id,start,teams:teams.map(teamName),score,finish,regulation});
export function hockeyForm(history,game) {
  const earlier = history.filter(row => row.start < game.start).toReversed();
  const recent = game.teams.map(team => earlier.filter(row => row.teams.includes(team)).slice(0,10).map(compact));
  const meetings = earlier.filter(row => game.teams.every(team => row.teams.includes(team))).map(compact);
  const form = game.teams.map(team => seasonForm(earlier,team));
  return {recent,meetings,form};
}
