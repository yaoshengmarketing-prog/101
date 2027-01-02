import { easternDay, pregameLocked, shift } from './sports.mjs';
import { gameKey, same, teamKey, teamName } from './hockey.mjs';
import {repairResults} from './match-integrity.mjs';
import {nhlScheduleForDates} from './league-scoreboard-history.mjs';

const sum = pairs => pairs.reduce(([a,b],[x,y]) => [a+x,b+y],[0,0]);
const tally = (values,labels,group) => values.reduce((counts,value) => {
  counts[group(value)]++;
  return counts;
},Object.fromEntries(labels.map(label => [label,0])));
const average = values => values.length ? Number((values.reduce((a,b) => a+b,0)/values.length).toFixed(2)) : null;
const seasonYear = value => {
  const raw = String(value ?? '');
  if (/^\d{4}$/.test(raw)) return Number(raw);
  if (/^\d{8}$/.test(raw) && Number(raw.slice(4)) === Number(raw.slice(0,4)) + 1) return Number(raw.slice(0,4));
  return null;
};
const validScorePair = pair => Array.isArray(pair) && pair.length === 2 &&
  pair.every(value => Number.isInteger(value) && value >= 0);
const matchHistoryGame = (game,checks,primary,official,seasonStart) => {
  const exact = checks.get(gameKey(game));
  if (exact) return exact;
  // ESPN 可能更新實際開球時間。隊伍方向、美東日與半小時窗都一致時才採用唯一核對場。
  const sameDay = row => same(row.teams,game.teams) &&
    Number.isFinite(Date.parse(row.start)) && easternDay(row.start) === easternDay(game.start);
  const distance = row => Math.abs(Date.parse(row.start)-Date.parse(game.start));
  const matches = [...checks.values()].filter(row => sameDay(row) && distance(row) <= 30*60_000);
  if (matches.length) return matches.length === 1 ? matches[0] : null;

  // 2026-12-28 SJS at WPG：ESPN 01:00Z、NHL 00:00Z，同一常規賽完賽 5–0。
  // 只在兩來源均有明確球季、同美東日／方向均只有一場、三節分數完整時，
  // 將候選窗擴至一小時；不放寬比分、節次或球季的查核。
  if (!primary || !official || !seasonStart || game.stage !== 2 || game.status !== 'final' ||
      game.finish !== 'regulation' || !validScorePair(game.score) ||
      !Array.isArray(game.periods) || game.periods.length !== 3 || !game.periods.every(validScorePair) ||
      !same(sum(game.periods),game.score) || !game.teams.every(Boolean) || game.teams[0] === game.teams[1] ||
      primary.filter(sameDay).length !== 1) return null;
  const candidates = official.filter(sameDay);
  if (candidates.length !== 1) return null;
  const [candidate] = candidates;
  const year = seasonYear(game.season);
  if (year === null || year !== seasonYear(candidate.season) ||
      year !== seasonYear(String(seasonStart).slice(0,4)) || distance(candidate) > 60*60_000) return null;
  return verifiedHistoryGame(game,candidate) ? candidate : null;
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

function storeHistoryGame(archive,row) {
  const old = archive[row.id];
  const next = {...old,...row};
  if (old?.lines) next.lines = old.lines;
  const minimum = Math.min(...row.score);
  const regulation = row.finish === 'regulation' ? row.score : [minimum,minimum];
  const sameRegulation = same(old?.teams,row.teams) && same(old?.regulation,regulation);
  if (sameRegulation && !row.periods && old.periods) next.regulation = old.regulation;
  if (!sameRegulation && !row.periods) delete next.periods;
  if (!sameRegulation || row.periods && !same(old?.periods,row.periods)) delete next.goals60;
  archive[row.id] = next;
  return true;
}

const orderedGames = archive => Object.values(archive).sort((a,b) => a.start.localeCompare(b.start) || a.id-b.id);
const indexedGames = history => Object.fromEntries((history?.games ?? []).map(row => [row.id,row]));
// 官方每週賽程可跨查詢範圍重疊；只去除完全相同的同 ID 觀測。
// 同 ID 但時間、比分、球季等衝突，仍保留兩筆讓擴窗核對拒絕。
const distinctOfficial = rows => [...new Map(rows.map(row => [
  JSON.stringify([row.id,row.start,row.teams,row.status,row.stage,row.season,row.finish,row.score,row.zone]),row
])).values()];

export function repairHockeyHistory(history, primary, official, seasonStart, primaryCandidates = primary) {
  if (!seasonStart) return {history,backfilled:[],corrected:[]};
  const checks = new Map(official.filter(row => row.status === 'final').map(row => [gameKey(row),row]));
  const verified = primary.flatMap(game => {
    const row = verifiedHistoryGame(game,matchHistoryGame(game,checks,primaryCandidates,official,seasonStart));
    return row && easternDay(row.start) >= seasonStart ? [row] : [];
  });
  const prior = history?.seasonStart === seasonStart ? history : null;
  if (!prior && !verified.length) return {history,backfilled:[],corrected:[]};
  const archive = indexedGames(prior);
  const changes = repairResults(archive,verified,{keyFor:row => String(row.id),store:storeHistoryGame});
  return {history:{schema:1,checked:[],...prior,seasonStart,games:orderedGames(archive)},...changes};
}

export async function sweepHockeyHistory(history,games,request,log = console.log,{season,rescanFrom = -Infinity} = {}) {
  const finals = games.filter(game => game.status === 'final' && (season === undefined || game.season === season));
  const latest = finals.reduce((year,game) => Math.max(year,game.season),0);
  const primary = finals.filter(game => game.season === latest);
  const saved = history?.seasonStart?.startsWith(String(latest)) ? history : null;
  const savedByFixture = new Map((saved?.games ?? []).map(game => [gameKey(game),game]));
  const needsCheck = primary.filter(game => {
    if (Date.parse(game.start) >= rescanFrom) return true;
    const prior = savedByFixture.get(gameKey(game));
    return !same(prior?.score,game.score) || prior.finish !== game.finish;
  });
  const official = await nhlScheduleForDates(needsCheck.map(game => easternDay(game.start)),request);
  if (!official.complete) log('::warning::NHL 部分官方賽程未取得或達到掃描上限，沿用已核對的比分');
  const seasonStart = official.seasonStart?.startsWith(String(latest)) ?
    official.seasonStart : saved?.seasonStart;
  const result = repairHockeyHistory(history,needsCheck,official.games,seasonStart,games.filter(game => game.season === latest));
  return {...result,complete:official.complete};
}

export async function collectSeasonHistory({seasonStart,firstEastern,previous,primaryGames,officialGames,loadEspn,loadOfficial}) {
  const prior = previous?.seasonStart === seasonStart ? previous : null;
  const checked = new Set(prior?.checked ?? []);
  const archive = indexedGames(prior);
  const needed = [];
  for (let date = seasonStart; date < firstEastern; date = shift(date,1)) {
    if (!checked.has(date) && needed.length < 14) needed.push(date);
  }
  const weeks = [];
  for (const date of needed) {
    if (!weeks.length || date >= shift(weeks.at(-1),7)) weeks.push(date);
  }
  const [boards,official] = await Promise.all([
    loadEspn(needed),Promise.all(weeks.map(loadOfficial)),
  ]);
  const covered = new Set(official.flatMap(source => source.data?.dates ?? []));
  const officialByDate = Map.groupBy(distinctOfficial([...official.flatMap(source => source.data?.games ?? []),...officialGames]),
    game => easternDay(game.start));
  needed.forEach((date,i) => {
    if (!covered.has(date) || !boards[i].data) return;
    const candidates = officialByDate.get(date) ?? [];
    const primary = boards[i].data;
    const checks = new Map(candidates.filter(row => row.status === 'final')
      .map(row => [gameKey(row),row]));
    // 只鎖定雙方已對全的日期，漏掉的日期下一輪可再補。
    const completed = new Set();
    for (const game of primary) {
      if (![2,3].includes(game.stage) || !['final','postponed','cancelled','abandoned'].includes(game.status)) {
        if ([2,3].includes(game.stage)) return;
        continue;
      }
      const row = verifiedHistoryGame(game,matchHistoryGame(game,checks,primary,candidates,seasonStart));
      if (row) {
        storeHistoryGame(archive,row);
        completed.add(row.id);
      }
    }
    if ([...checks.values()].filter(row => [2,3].includes(row.stage)).every(row => completed.has(row.id)) &&
        boards[i].data.filter(game => game.status === 'final' && [2,3].includes(game.stage)).length === completed.size) checked.add(date);
  });
  const candidates = distinctOfficial(officialGames);
  const checks = new Map(candidates.map(row => [gameKey(row),row]));
  for (const game of primaryGames) {
    const row = verifiedHistoryGame(game,matchHistoryGame(game,checks,primaryGames,candidates,seasonStart));
    if (row) storeHistoryGame(archive,row);
  }
  return {schema:1,...prior,seasonStart,checked:[...checked].sort(),
    games:orderedGames(archive)};
}

// 快取欄位依進球順序排列，每筆為節次、進球方（客 0／主 1）、該節已過秒數。
export function regulationGoals(payload,game) {
  const periods = payload?.summary?.scoring;
  if (payload?.id !== game.id || payload.gameType !== 2 || !['OFF','FINAL'].includes(payload.gameState) ||
      !same([teamKey(payload.awayTeam?.abbrev),teamKey(payload.homeTeam?.abbrev)],game.teams) ||
      !same([payload.awayTeam.score,payload.homeTeam.score],game.score) ||
      !Array.isArray(periods) || game.periods?.length !== 3) return null;
  const running = [0,0], result = [];
  for (const [i,expected] of game.periods.entries()) {
    const number = i+1;
    const matches = periods.filter(entry => entry?.periodDescriptor?.number === number);
    if (matches.length !== 1 || matches[0].periodDescriptor.periodType !== 'REG' ||
        !Array.isArray(matches[0].goals)) return null;
    const period = [0,0];
    let lastTime = 0;
    for (const goal of matches[0].goals) {
      const side = game.teams.indexOf(teamKey(goal?.teamAbbrev?.default));
      const time = /^(\d{1,2}):([0-5]\d)$/.exec(goal?.timeInPeriod);
      const elapsed = time ? Number(time[1])*60+Number(time[2]) : NaN;
      if (side < 0 || !Number.isFinite(elapsed) || elapsed < lastTime || elapsed > 20*60) return null;
      period[side]++;
      running[side]++;
      if (!same(running,[goal.awayScore,goal.homeScore])) return null;
      result.push([number,side,elapsed]);
      lastTime = elapsed;
    }
    if (!same(period,expected)) return null;
  }
  return result;
}

const goalsBatchLimit = 24;
export async function backfillRegulationGoals(history,loadLanding) {
  if (!history) return history;
  const pending = history.games.filter(game => game.stage === 2 && game.regulation && game.periods &&
    !Array.isArray(game.goals60)).sort((a,b) => b.id-a.id);
  if (!pending.length) return history;
  const split = pending.findIndex(game => game.id < history.goalDetailsCursor);
  const batch = (split > 0 ? [...pending.slice(split),...pending.slice(0,split)] : pending).slice(0,goalsBatchLimit);
  const fetched = await Promise.allSettled(batch.map(async game => [game.id,await loadLanding(game)]));
  const good = new Map(fetched.flatMap(row => row.status === 'fulfilled' && Array.isArray(row.value[1]) ? [row.value] : []));
  return {...history,goalDetailsCursor:batch.at(-1).id,
    games:history.games.map(game => good.has(game.id) ? {...game,goals60:good.get(game.id)} : game)};
}

const relative = (score,i) => [score[i],score[1-i]];
const goalMeans = pairs => ({count:pairs.length,scored:average(pairs.map(pair => pair[0])),allowed:average(pairs.map(pair => pair[1]))});
const outcome = ([scored,allowed]) => scored > allowed ? 'wins' : scored < allowed ? 'losses' : 'draws';
const totalBucket = value => value <= 4 ? '0–4' : value >= 8 ? '8 以上' : String(value);
const spreadBucket = ([scored,allowed]) => {
  const margin = Math.abs(scored-allowed);
  return margin >= 4 ? '4 以上' : String(margin);
};
const topScores = pairs => Array.from(Map.groupBy(pairs,score => score.join(' : ')),
  ([score,games]) => [score,games.length]).sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0])).slice(0,3);
const oddTotals = totals => totals.filter(total => total % 2).length;
function scoped(pairs,locations) {
  const totals = pairs.map(([scored,allowed]) => scored+allowed);
  const both = pairs.filter(([scored,allowed]) => scored > 0 && allowed > 0).length;
  const record = tally(pairs,['wins','draws','losses'],outcome);
  const sides = [0,1].map(side => {
    const split = pairs.filter((_,i) => locations[i] === side);
    return {...goalMeans(split), goalMargins:split.map(([scored,allowed]) => scored - allowed),
      margins:tally(split,['0','1','2','3','4 以上'],spreadBucket)};
  });
  return {count:pairs.length,record,both,goalTotals:totals,odd:oddTotals(totals),
    totals:tally(totals,['0–4','5','6','7','8 以上'],totalBucket),top:topScores(pairs),sides};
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

const goalSide = (goal,i) => !goal ? 'none' : goal[1] === i ? 'team' : 'opponent';
function goalOrder(games) {
  const labels = ['team','opponent','none'];
  return {count:games.length,
    first:tally(games,labels,({goals60,i}) => goalSide(goals60[0],i)),
    last:tally(games,labels,({goals60,i}) => goalSide(goals60.at(-1),i))};
}

function highestPeriod(periods) {
  const totals = periods.map(([away,home]) => away+home);
  const max = Math.max(...totals);
  return totals.indexOf(max) === totals.lastIndexOf(max) ? String(totals.indexOf(max)+1) : 'tied';
}

const goalSums = pairs => pairs.map(([away,home]) => away+home);
function marketTeamForm(games,team,venue) {
  const playable = games.flatMap(game => {
    const i = game.teams.indexOf(team);
    return i < 0 || !game.regulation ? [] : [{...game,i}];
  });
  const scores = playable.map(({regulation,i}) => relative(regulation,i));
  const periods = playable.filter(game => game.periods?.length === 3);
  const first = periods.map(({periods,i}) => relative(periods[0],i));
  const firstTotals = goalSums(first);
  const goals = playable.filter(game => Array.isArray(game.goals60));
  return {
    regulation:{count:scores.length,scored:scores.map(([scored]) => scored),allowed:scores.map(([,allowed]) => allowed),odd:oddTotals(goalSums(scores)),top:topScores(scores)},
    firstPeriod:{count:first.length,result:tally(first,['wins','draws','losses'],outcome),
      goalTotals:firstTotals,combined:average(firstTotals)},
    highestPeriod:{count:periods.length,results:tally(periods,['1','2','3','tied'],game => highestPeriod(game.periods))},
    goals:goalOrder(goals),venueGoals:goalOrder(goals.filter(game => game.i === venue)),
  };
}

export function hockeyMarketPregame(history,game,stamp,previous) {
  if (pregameLocked(game,previous,Date.parse(game.start) <= Date.parse(stamp))) {
    return {...previous,locked:true};
  }
  if (!history) return previous;
  const earlier = history.games.filter(row => row.stage === 2 && row.start < stamp && row.start < game.start);
  return {locked:false,updatedAt:stamp,
    teams:game.teams.map((team,i) => marketTeamForm(earlier,team,i))};
}
