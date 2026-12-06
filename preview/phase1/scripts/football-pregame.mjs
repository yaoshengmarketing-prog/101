import { day, espnSite, footballTeam } from './sports.mjs';
import { footballSources, footballCsv, footballSchedule, footballHistoryHalf, footballSummary, fplInjuries, sportsgamblerInjuries } from './football-pregame-sources.mjs';
import { localizedInjuries } from './football-player-names.mjs';
import { excludedGame, finalScore } from './odds.mjs';
import format from '../assets/format.js';

const dayMs = 86400000;
const involved = (row,id) => row.homeId === id || row.awayId === id;
const before = (rows,start) => (rows ?? []).filter(row => Date.parse(row.start) < Date.parse(start))
  .toSorted((a,b) => Date.parse(b.start) - Date.parse(a.start));

// 同季同主客的聯賽只交手一次。對賽含其他賽事，仍須核對開球日期。
const sameTeams = (a,b) => a.homeId === b.homeId && a.awayId === b.awayId;
const sameGame = (a,b) => (a.id && a.id === b.id) ||
  (sameTeams(a,b) && Math.abs(Date.parse(a.start) - Date.parse(b.start)) < 18 * 3600000);
const unique = (primary, backup = [], matches = sameGame) => [...primary,...backup]
  .reduce((rows,row) => rows.some(existing => matches(existing,row)) ? rows : [...rows,row], []);
const namedTeam = id => {
  const team = footballTeam(id);
  return team.unmapped ? null : team;
};
const percent = (count,samples) => samples ? Math.round(100 * count / samples) : null;
const rate = (rows, test) => percent(rows.filter(test).length, rows.length);
const average = new Intl.NumberFormat('en',{minimumFractionDigits:2,maximumFractionDigits:2,roundingMode:'halfEven'});

export function footballSeason(start) {
  const [year, month] = day(start).split('-').map(Number);
  return month < 7 ? year - 1 : year;
}
const seasonCode = year => String(year).slice(-2) + String(year + 1).slice(-2);

function teamScore(row,id) {
  const home = row.homeId === id;
  return home ? [row.homeGoals,row.awayGoals] : [row.awayGoals,row.homeGoals];
}

function teamRecord(rows,id,home) {
  const scores = rows.filter(row => (row.homeId === id) === home).map(row => teamScore(row,id));
  if (!scores.length) return null;
  const counts = [0,0,0];
  let goalsFor = 0, goalsAgainst = 0;
  for (const [scored,conceded] of scores) {
    counts[1 - Math.sign(scored - conceded)]++;
    goalsFor += scored;
    goalsAgainst += conceded;
  }
  return { played:scores.length, wins:counts[0], draws:counts[1], losses:counts[2],
    goalsFor:average.format(goalsFor / scores.length), goalsAgainst:average.format(goalsAgainst / scores.length) };
}

function halfForm(scores) {
  if (!scores.length) return {count:0};
  const result = [0,0,0];
  for (const [scored,allowed] of scores) result[1 - Math.sign(scored - allowed)]++;
  return {count:scores.length,result,
    mean:[0,1].map(i => average.format(scores.reduce((total,row) => total + row[i],0) / scores.length))};
}

function marketForm(rows,id) {
  const scores = rows.map(row => teamScore(row,id));
  const halves = rows.flatMap((row,i) => {
    if (!row.half?.every(value => Number.isInteger(value) && value >= 0) || row.half.length !== 2 ||
        row.half[0] > row.homeGoals || row.half[1] > row.awayGoals) return [];
    const first = row.homeId === id ? row.half : row.half.toReversed();
    return [[first,scores[i].map((value,j) => value - first[j])]];
  });
  const margin = [0,0,0,0,0];
  for (const [scored,allowed] of scores) margin[Math.max(-2,Math.min(2,scored - allowed)) + 2]++;
  const totals = scores.map(([scored,allowed]) => scored + allowed).sort((a,b) => a - b);
  const frequent = Array.from(Map.groupBy(scores,row => row.join(':')),([score,occurrences]) => [score,occurrences.length])
    .sort(([a,n],[b,m]) => m - n || a.localeCompare(b)).slice(0,3);
  return {totals,margin,frequent,halves:[0,1].map(i => halfForm(halves.map(row => row[i])))};
}

function habits(rows,id) {
  if (!rows.length) return null;
  const scores = rows.map(row => teamScore(row,id));
  return {
    firstHalf:rate(rows.filter(row => row.half),row => row.half[0] + row.half[1] >= 1),
    bothScore:rate(scores,([a,b]) => a > 0 && b > 0),
    cleanSheet:rate(scores,([,b]) => b === 0),
    noGoal:rate(scores,([a]) => a === 0),
    draw:rate(scores,([a,b]) => a === b),
  };
}

function marketRate(rows, line, margin, minimum) {
  const outcomes = rows.filter(row => marketNumber(row[line]) !== null).map(row => {
    const result = format.asianOutcome(margin(row));
    return line === 'spread' && row.threeWay && result === 'push' ? 'loss' : result;
  });
  const settled = outcomes.filter(result => result !== 'push');
  if (settled.length < minimum) return { accumulating:true };
  if (!settled.length) return null;
  const wins = settled.reduce((count,result) => count + ({win:1,halfWin:0.5}[result] ?? 0),0);
  return { percent:percent(wins,settled.length), wins, samples:settled.length };
}

export function marketRates(rows,id,minimum,excluded,fixtures) {
  const settled = rows.filter(row => finalScore([row.awayGoals,row.homeGoals]) && !excludedGame(row,excluded,fixtures));
  return {
    spread:marketRate(settled,'spread',row => (row.homeGoals - row.awayGoals + Number(row.spread)) * (row.homeId === id ? 1 : -1),minimum),
    over:marketRate(settled,'total',row => row.homeGoals + row.awayGoals - row.total,minimum),
  };
}

function restDays(rows,start) {
  if (!rows.length) return null;
  return {
    days:(Date.parse(day(start)) - Date.parse(day(rows[0].start))) / dayMs,
    week:rows.filter(row => Date.parse(start) - Date.parse(row.start) <= 7 * dayMs).length,
  };
}

function headToHead(primary, fallback, game) {
  const pair = rows => before(rows,game.start).filter(row => involved(row,game.home.id) && involved(row,game.away.id));
  const meetings = unique(pair(primary));
  return (meetings.length >= 5 ? meetings : before(unique(meetings,pair(fallback)),game.start)).slice(0,5);
}

export function footballAnalysis(game, { schedules, csv, summary, oldCsv, injuries, archived, internationalArchive, excluded, fixtures, crossLeagueRecent }) {
  const sides = [game.away,game.home].map((team,index) => {
    const id = team.id;
    // 比分以球隊賽程為準，CSV 補比分缺漏、半場及盤口。
    const csvGames = (csv ?? []).filter(row => involved(row,id));
    const matches = before(unique(schedules[index] ?? [],csvGames,sameTeams),game.start).map(row => {
      const line = csvGames.find(other => sameTeams(row,other));
      return { ...row, half:line?.half ?? row.half ?? null, spread:line?.spread ?? null, total:line?.total ?? null };
    });
    const recentAll = before(unique(summary?.recent[id] ?? [],matches),game.start);
    const recent = (crossLeagueRecent ? recentAll : matches).slice(0,5).flatMap(row => {
      const home = row.homeId === id;
      const opponent = namedTeam(home ? row.awayId : row.homeId);
      const [scored,conceded] = teamScore(row,id);
      return opponent || crossLeagueRecent ? [{ date:day(row.start), home, opponent, scored, conceded,
        result:scored > conceded ? '勝' : scored < conceded ? '負' : '和' }] : [];
    });
    const savedLines = before(archived,game.start).filter(row => involved(row,id));
    const marketRows = internationalArchive ? before(internationalArchive,game.start).filter(row => involved(row,id)) : matches;
    const international = marketRates(marketRows,id,internationalArchive ? format.coverMinimum : 0,excluded,fixtures);
    return { recent:recent.length ? recent : null, record:teamRecord(matches,id,index === 1), rest:restDays(recentAll,game.start),
      habits:habits(matches,id), markets:marketForm(matches,id), international:international.spread || international.over ? international : null,
      taiwan:id ? marketRates(savedLines,id,format.coverMinimum,excluded,fixtures) : null, injuries:injuries?.[id] ?? null };
  });
  const meetings = headToHead(summary?.meetings,[...(csv ?? []), ...(oldCsv ?? [])],game)
    .map(row => ({ date:day(row.start), home:namedTeam(row.homeId), away:namedTeam(row.awayId),
      homeGoals:row.homeGoals, awayGoals:row.awayGoals }));
  return { sides, meetings:meetings.length ? meetings : null };
}

export function footballCollector(league, request, missingPlayerNames, excluded, fixtures) {
  const [division,slug] = footballSources[league.id] ?? [];
  const root = `${espnSite}/${league.api}`;
  const get = (item,source,url,decode,parse,attempts) =>
    request(`${league.id}.football.${item}`,source,url,decode,parse,undefined,attempts).then(row => row.data);
  const cache = new Map();
  function once(key, fetchData) {
    if (!cache.has(key)) cache.set(key,fetchData());
    return cache.get(key);
  }
  const csv = year => division ? once('csv/' + year, () => get('csv.' + year,'football-data',
    `https://www.football-data.co.uk/mmz4281/${seasonCode(year)}/${division}.csv`,
    text => text, text => footballCsv(text,division),1)) : null;
  const schedule = (id,year) => id ? once('schedule/' + year + '/' + id, () => get('schedule.' + id,'ESPN',
    `${root}/teams/${id}/schedule?season=${year}`,JSON.parse,payload => footballSchedule(payload,league.id,year,id),1)) : null;
  const backupInjuries = () => once('injuries', () => get('injuries','sportsgambler',
    `https://www.sportsgambler.com/injuries/football/${slug}/`,text => text,text => sportsgamblerInjuries(text,division)));
  async function injuries(ids,date) {
    if (!slug) return null;
    if (league.id !== 'eng.1') return backupInjuries();
    const primary = await once('fpl', () => get('injuries.fpl','FPL','https://fantasy.premierleague.com/api/bootstrap-static/',
      JSON.parse,payload => fplInjuries(payload,date)));
    if (ids.every(id => primary?.[id] != null)) return primary;
    return { ...await backupInjuries(), ...primary };
  }
  async function collect(game,date,archive,oddsHistory) {
    const year = footballSeason(game.start);
    const ids = [game.away.id,game.home.id];
    const [schedules, current, summary, injuryLists] = await Promise.all([
      Promise.all(ids.map(id => schedule(id,year))),
      csv(year),
      game.espnId ? get('summary.' + game.id,'ESPN',`${root}/summary?event=${game.espnId}`,
        JSON.parse,payload => footballSummary(payload,game.espnId)) : null,
      injuries(ids,date),
    ]);
    // 沒有聯賽 CSV 時，只補最近八場已完賽的半場比分；同場兩隊共用請求。
    const withHalves = division ? schedules : await Promise.all(schedules.map(async matches => {
      const recent = before(matches,game.start).filter(row => row.id).slice(0,8);
      const halves = new Map(await Promise.all(recent.map(async row => [row.id,
        await once('history-half/' + row.id, () => get('history-half.' + row.id,'ESPN',
          `${root}/summary?event=${row.id}`,JSON.parse,payload => footballHistoryHalf(payload,row),1))])));
      return matches?.map(row => ({...row,half:halves.get(row.id) ?? null}));
    }));
    const oldCsv = division && ids.every(Boolean) && headToHead(summary?.meetings,current,game).length < 5 ? await csv(year - 1) : null;
    const translated = Object.fromEntries([game.away,game.home].map(team =>
      [team.id,localizedInjuries(injuryLists?.[team.id],team,missingPlayerNames)]));
    const internationalArchive = !division && oddsHistory?.flatMap(row => {
      if (!row.id || !finalScore(row.score) || !row.international?.close) return [];
      const awayId = [game.away,game.home].find(team => team.key === row.away)?.id;
      const homeId = [game.away,game.home].find(team => team.key === row.home)?.id;
      if (!awayId && !homeId) return [];
      return [{ ...row.international.close, id:row.id, start:row.start, awayId, homeId,
        awayGoals:row.score[0], homeGoals:row.score[1] }];
    });
    return footballAnalysis(game,{ schedules:withHalves, csv:current, summary, oldCsv, injuries:translated, crossLeagueRecent:!division,
      archived:archive.filter(row => row.league === league.id), internationalArchive, excluded, fixtures });
  }
  return Object.assign(collect,{ csv });
}

const marketNumber = value => typeof value === 'number' || (typeof value === 'string' && value.trim()) ?
  (Number.isFinite(Number(value)) ? Number(value) : null) : null;

export function archiveFootballLine(rows, game, league) {
  const market = game.odds?.taiwan;
  const spread = marketNumber(market?.spread), total = marketNumber(market?.total);
  const score = game.extended ? game.regulationScore : game.score;
  if (game.status !== 'final' || !game.away.id || !game.home.id || !finalScore(score) ||
      (spread === null && total === null)) return;
  const [awayGoals,homeGoals] = score;
  const row = { id:game.espnId ?? game.id, league, start:game.start, homeId:game.home.id, awayId:game.away.id,
    homeGoals, awayGoals, spread, total, ...(marketNumber(market?.spreadPrice?.draw) !== null ? {threeWay:true} : {}) };
  const previous = rows.findIndex(existing => existing.league === league && sameGame(existing,row));
  if (previous < 0) rows.push(row);
  else rows[previous] = row;
}
