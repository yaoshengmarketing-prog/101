import { cornerSeason as footballSeason, cornerLeagues, cornerPair, cornerTeams, sameCornerGame } from './football-corners.mjs';
import { standingsStage } from './football-standings-history.mjs';
import { resultTotals } from './match-integrity.mjs';
import { day, espnSite, footballTeam } from './sports.mjs';
import { footballSources, footballCsv, footballSchedule, footballHistoryHalf, footballHistoryMatch, footballSummary, fplInjuries, sportsgamblerInjuries } from './football-pregame-sources.mjs';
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

export {footballSeason};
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

const resultIndex = ([scored,allowed]) => 1 - Math.sign(scored - allowed);
const pairTotal = ([scored,allowed]) => scored + allowed;
function distribution(values, size) {
  const counts = Array(size).fill(0);
  for (const value of values) counts[value]++;
  return {count:values.length,values:counts};
}

const matchHalves = matches => matches.flatMap(({first,second,score}) => first ? [[first,second,score]] : []);

function marketHistory(matches,id,season,previous) {
  const scores = matches.map(({score}) => score);
  const halves = matchHalves(matches);
  const both = indexes => {
    const yes = indexes.filter(i => scores[i].every(value => value > 0)).length;
    return {count:indexes.length,values:[yes]};
  };
  const first = matches.flatMap(({row,score}) => {
    if (row.firstGoal === id) return [0];
    if (row.firstGoal === (row.homeId === id ? row.awayId : row.homeId)) return [1];
    const [scored,allowed] = score;
    // 只有一隊有進球，或正規時間是 0:0，正規終場比分即可判定第1球。
    return scored && allowed ? [] : [scored ? 0 : allowed ? 1 : 2];
  });
  const indexes = scores.map((_,i) => i);
  const highHalf = measure => distribution(halves.map(([first,second]) => {
    const difference = measure(first) - measure(second);
    return difference > 0 ? 0 : difference < 0 ? 1 : 2;
  }),3);
  const history = {
    season,
    bothScore:both(indexes),
    bothHome:both(indexes.filter(i => matches[i].row.homeId === id)),
    bothAway:both(indexes.filter(i => matches[i].row.awayId === id)),
    halfFull:distribution(halves.map(([half,,full]) => 3 * resultIndex(half) + resultIndex(full)),9),
    firstGoal:distribution(first,3),
    teamGoals:{count:scores.length,values:scores.map(([scored]) => scored).sort((a,b) => a - b)},
    totalGoals:distribution(scores.map(score => Math.min(4,pairTotal(score))),5),
    highHalf:highHalf(pairTotal),
    highTeamHalf:highHalf(([scored]) => scored),
    oddEven:distribution(scores.map(score => 1 - pairTotal(score) % 2),2),
    teamOddEven:distribution(scores.map(([scored]) => 1 - scored % 2),2),
    halfOddEven:distribution(halves.map(([score]) => 1 - pairTotal(score) % 2),2),
  };
  if (previous?.season === season) {
    for (const [key,value] of Object.entries(history)) {
      if (previous[key]?.count > value.count) history[key] = previous[key];
    }
  }
  return history;
}

function marketForm(rows,id,season,previous) {
  const matches = rows.map(row => {
    const score = teamScore(row,id);
    if (!row.half?.every(value => Number.isInteger(value) && value >= 0) || row.half.length !== 2 ||
        row.half[0] > row.homeGoals || row.half[1] > row.awayGoals) return {row,score};
    const first = row.homeId === id ? row.half : row.half.toReversed();
    return {row,score,first,second:score.map((value,j) => value - first[j])};
  });
  const scores = matches.map(({score}) => score);
  const halves = matchHalves(matches);
  const margin = [0,0,0,0,0];
  for (const [scored,allowed] of scores) margin[Math.max(-2,Math.min(2,scored - allowed)) + 2]++;
  const totals = scores.map(([scored,allowed]) => scored + allowed).sort((a,b) => a - b);
  const frequent = Array.from(Map.groupBy(scores,row => row.join(':')),([score,occurrences]) => [score,occurrences.length])
    .sort(([a,n],[b,m]) => m - n || a.localeCompare(b)).slice(0,3);
  return {totals,margin,frequent,halves:[0,1].map(i => halfForm(halves.map(row => row[i]))),
    // 日職的同一個年度回應可能混入上半年過渡賽，按站內賽季起點取樣。
    ...(season !== undefined ? {history:marketHistory(
      matches.filter(({row}) => footballSeason(row.start) === season),id,season,previous)} : {})};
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

export function footballAnalysis(game, { schedules, csv, summary, oldCsv, injuries, archived, internationalArchive,
  excluded, fixtures, crossLeagueRecent, includeMarketHistory = true, previous }) {
  const sides = [game.away,game.home].map((team,index) => {
    const id = team.id;
    // 比分以球隊賽程為準，CSV 補比分缺漏、半場及盤口。
    const csvGames = (csv ?? []).filter(row => involved(row,id));
    const matches = before(unique(schedules[index] ?? [],csvGames,csv ? sameTeams : sameGame),game.start).map(row => {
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
      habits:habits(matches,id), markets:marketForm(matches,id,includeMarketHistory ? footballSeason(game.start) : undefined,
        previous?.sides?.[index]?.markets?.history), international:international.spread || international.over ? international : null,
      taiwan:id ? marketRates(savedLines,id,format.coverMinimum,excluded,fixtures) : null, injuries:injuries?.[id] ?? null };
  });
  const meetings = headToHead(summary?.meetings,[...(csv ?? []), ...(oldCsv ?? [])],game)
    .map(row => ({ date:day(row.start), home:namedTeam(row.homeId), away:namedTeam(row.awayId),
      homeGoals:row.homeGoals, awayGoals:row.awayGoals }));
  return { sides, meetings:meetings.length ? meetings : null };
}

export const footballHistoryLimit = 16;
const footballHistoryRetry = 6 * 3600000;
const historyKey = (league,row) => league + '/' + row.id;
const sameHistoryScore = (entry,row) => entry?.score?.[0] === row.homeGoals && entry.score[1] === row.awayGoals &&
  entry?.teams?.[0] === row.homeId && entry.teams[1] === row.awayId;

export function footballCollector(league, request, missingPlayerNames, excluded, fixtures, historyFor = () => ({})) {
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
  function rememberInternationalLines(rows, history) {
    for (const row of rows ?? []) {
      if (!Number.isFinite(row.spread)) continue;
      const ordered = [row.homeId,row.awayId];
      const matches = Object.entries(history).filter(([key,result]) => key.startsWith(league.id + '/') &&
        result.teams[0] === ordered[0] && result.teams[1] === ordered[1] &&
        result.score[0] === row.homeGoals && result.score[1] === row.awayGoals &&
        Math.abs(Date.parse(result.start)-Date.parse(row.start)) < 2*3600000);
      if (matches.length !== 1) continue;
      const [,result] = matches[0];
      result.internationalLine = {start:result.start,homeId:row.homeId,awayId:row.awayId,
        homeGoals:row.homeGoals,awayGoals:row.awayGoals,spread:row.spread};
    }
  }
  const schedule = (id,year) => id ? once('schedule/' + year + '/' + id, async () => {
    const rows = await get('schedule.' + id,'ESPN',`${root}/teams/${id}/schedule?season=${year}`,JSON.parse,
      payload => footballSchedule(payload,league.id,year,id),1);
    const history = historyFor(year);
    for (const row of rows ?? []) {
      const existing = history[historyKey(league.id,row)];
      if (sameHistoryScore(existing,row) && !existing.start) existing.start = row.start;
    }
    return rows;
  }) : null;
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
  async function prefetchHistory(games,asOf) {
    const teams = new Map();
    for (const game of games) {
      const year = footballSeason(game.start);
      for (const id of [game.away.id,game.home.id]) {
        const key = year + '/' + id;
        if (id && (!teams.has(key) || Date.parse(game.start) > Date.parse(teams.get(key).start))) {
          teams.set(key,{id,year,start:game.start});
        }
      }
    }
    const matches = (await Promise.all([...teams.values()].map(async ({id,year,start}) => {
      const [rows, lines] = await Promise.all([schedule(id,year),csv(year)]);
      const history = historyFor(year);
      return before(rows,start).flatMap((row,index) => {
        if (!row.id || footballSeason(row.start) !== year || !row.homeGoals && !row.awayGoals) return [];
        const key = historyKey(league.id,row);
        const entry = history[key];
        if (entry && !sameHistoryScore(entry,row)) return [];
        const saved = sameHistoryScore(entry,row) ? entry : {};
        const needFirst = row.homeGoals && row.awayGoals && !saved.firstGoal;
        const needHalf = !saved.half && !lines?.some(line => sameGame(row,line) && line.half);
        return (needFirst || needHalf) && !(saved.retryAfter > asOf)
          ? [{key,row,index,history,saved,needFirst,needHalf}] : [];
      });
    }))).flat().sort((a,b) => a.index - b.index || Date.parse(b.row.start) - Date.parse(a.row.start));
    const unique = [...Map.groupBy(matches,match => match.key).values()].map(([match]) => match);
    await Promise.all(unique.slice(0,footballHistoryLimit).map(async ({key,row,history,saved,needFirst,needHalf}) => {
      const detail = await get('history-match.' + row.id,'ESPN',`${root}/summary?event=${row.id}`,
        JSON.parse,payload => footballHistoryMatch(payload,row),1);
      const half = detail?.half ?? saved.half;
      const firstGoal = detail?.firstGoal ?? saved.firstGoal;
      const {retryAfter,...previous} = saved;
      history[key] = {...previous,teams:[row.homeId,row.awayId],score:[row.homeGoals,row.awayGoals],start:saved.start ?? row.start,
        ...(half ? {half} : {}), ...(firstGoal ? {firstGoal} : {}),
        ...((needHalf && !half || needFirst && !firstGoal) ? {retryAfter:asOf + footballHistoryRetry} : {})};
    }));
  }
  async function collect(game,date,archive,oddsHistory,{historyReady,previous,includeMarketHistory = true} = {}) {
    const year = footballSeason(game.start);
    const ids = [game.away.id,game.home.id];
    const [schedules, current, summary, injuryLists] = await Promise.all([
      Promise.all(ids.map(id => schedule(id,year))),
      csv(year),
      game.espnId ? get('summary.' + game.id,'ESPN',`${root}/summary?event=${game.espnId}`,
        JSON.parse,payload => footballSummary(payload,game.espnId)) : null,
      injuries(ids,date),
    ]);
    await historyReady;
    const history = historyFor(year);
    await once('historical-lines/' + year,() => rememberInternationalLines(current,history));
    const withHistory = schedules.map(matches => matches?.map(row => {
      const entry = history[historyKey(league.id,row)];
      const saved = sameHistoryScore(entry,row) ? entry : null;
      return {...row,half:saved?.half ?? (!row.homeGoals && !row.awayGoals ? [0,0] : row.half),
        ...(saved?.firstGoal ? {firstGoal:saved.firstGoal} : {})};
    }));
    // 歐戰已開賽時首次建立舊版資料，沿用原先的近八場分半資料。
    const withHalves = division || includeMarketHistory ? withHistory : await Promise.all(withHistory.map(async matches => {
      const recent = before(matches,game.start).filter(row => row.id).slice(0,8);
      const halves = new Map(await Promise.all(recent.filter(row => !row.half).map(async row => [row.id,
        await once('history-half/' + row.id, () => get('history-half.' + row.id,'ESPN',
          `${root}/summary?event=${row.id}`,JSON.parse,payload => footballHistoryHalf(payload,row),1))])));
      return matches?.map(row => ({...row,half:row.half ?? halves.get(row.id) ?? null}));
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
      archived:archive.filter(row => row.league === league.id), internationalArchive, excluded, fixtures, includeMarketHistory, previous });
  }
  return Object.assign(collect,{ csv,prefetchHistory });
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

export const cornerThresholds = [8.5,9.5,10.5,11.5];
const cornerTime = Date.parse;
const sumCorners = pair => pair[0] + pair[1];
const cornerAverage = (values,n) => n ? Number((values / n).toFixed(2)) : null;

function cornerMeans(rows, team, field = 'full') {
  let forTeam = 0, against = 0;
  for (const row of rows) {
    const side = team ? row.teams.indexOf(team) : 0;
    forTeam += row[field][side];
    against += row[field][1 - side];
  }
  const n = rows.length;
  return [n,...[forTeam,against,forTeam + against].map(value => cornerAverage(value,n))];
}

function cornerPercentages(values, classify, bands) {
  const counts = Array(bands).fill(0);
  for (const value of values) counts[classify(value)]++;
  return [values.length,...counts];
}

function verifiedCornerRanks(league, table, fixtures) {
  if (!table?.length || table.length < 2 || new Set(table.map(row => row.team?.id)).size !== table.length ||
      new Set(table.map(row => row.rank)).size !== table.length ||
      table.some(row => !Number.isInteger(row.rank) || row.rank < 1 || row.rank > table.length)) return null;
  const totals = resultTotals(fixtures.filter(row => standingsStage(cornerLeagues.get(league),row.stage)),table);
  const agrees = table.every(row => {
    const stat = totals.get(row.team.id);
    return stat.played === row.played && 3 * stat.wins + stat.draws === row.points &&
      stat.pointsFor === row.goalsFor && stat.pointsAgainst === row.goalsAgainst;
  });
  return agrees ? new Map(table.map(row => [row.team.id,row.rank])) : null;
}

export function footballCornerAnalysis(game, league, {archive, lines, history = {}, standings, asOf} = {}) {
  const cut = cornerTime(game.start), observed = cornerTime(asOf);
  const eventId = String(game.espnId ?? game.id), teams = cornerTeams(game);
  const ownKey = league + '/' + eventId;
  const usable = (key,row) => key !== ownKey && key.startsWith(league + '/') && cornerTime(row.start) < cut;
  const finished = (row,at) => {
    const end = cornerTime(row.endedAt);
    const completion = Number.isFinite(end) ? end : Math.min(observed,cornerTime(at) || Infinity);
    return cornerTime(row.start) < completion && completion < cut;
  };
  const priorFixtures = Object.entries(history).filter(([key,row]) => {
    if (!usable(key,row) || !cornerPair(row.score)) return false;
    const corners = archive?.matches[key];
    const joined = sameCornerGame(row,corners);
    return finished({...row,endedAt:row.endedAt ?? (joined ? corners.endedAt : null)},joined ? corners.observedAt : null);
  }).sort(([,a],[,b]) => cornerTime(b.start) - cornerTime(a.start));
  const eligible = new Map(priorFixtures);
  const rows = Object.entries(archive?.matches ?? {}).filter(([key,row]) => usable(key,row) && cornerPair(row.full) &&
    (sameCornerGame(row,eligible.get(key)) || cornerLeagues.get(league)?.europe &&
      (row.stage || row.extended) && !history[key] && finished(row,row.observedAt)))
    .map(([,row]) => row).sort((a,b) => cornerTime(b.start) - cornerTime(a.start) || a.eventId.localeCompare(b.eventId));
  const storedLine = lines?.matches[eventId];
  const line = storedLine?.league === league && sameCornerGame(storedLine,{start:game.start,teams}) &&
    cornerTime(storedLine.observedAt) < cut ? {full:storedLine.full,half:storedLine.half} : null;
  const samples = teams.map(team => rows.filter(row => row.teams.includes(team)));
  if (!line && samples.every(sample => !sample.length)) return null;
  const ranks = cornerTime(standings?.at) < cut ?
    verifiedCornerRanks(league,standings.rows,priorFixtures.map(([,row]) => row)) : null;
  const latest = [storedLine && line ? storedLine.observedAt : null,...samples.flat().map(row => row.observedAt)]
    .filter(value => Number.isFinite(cornerTime(value))).sort((a,b) => cornerTime(b) - cornerTime(a))[0] ?? null;
  const sides = samples.map((sample,i) => {
    const team = teams[i];
    const home = sample.filter(row => row.teams[0] === team), away = sample.filter(row => row.teams[1] === team);
    const venue = i ? away : home;
    const half = sample.filter(row => cornerPair(row.half));
    const halfVenue = venue.filter(row => cornerPair(row.half));
    const margin = row => row[0] - row[1];
    const recent = priorFixtures.filter(([,row]) => row.teams.includes(team)).map(([key]) => key);
    const recentForm = n => {
      const ids = new Set(recent.slice(0,n));
      return cornerMeans(sample.filter(row => ids.has(league + '/' + row.eventId)),team);
    };
    const totals = sample.map(row => sumCorners(row.full));
    const atLine = (values,point) => Number.isFinite(point) ?
      cornerPercentages(values,value => 1 - Math.sign(value - point),3) : null;
    const rankGroup = (top) => cornerMeans(sample.filter(row => {
      const rank = ranks.get(row.teams.find(id => id !== team));
      return rank != null && (rank <= Math.floor(ranks.size / 2)) === top;
    }),team);
    return {
      venue:cornerMeans(venue,team),
      totals:[totals.length,...cornerThresholds.map(point => totals.filter(value => value > point).length)],
      fullTotal:atLine(totals,line?.full?.total), halfTotal:atLine(half.map(row => sumCorners(row.half)),line?.half?.total),
      forms:[cornerMeans(sample,team),cornerMeans(home,team),cornerMeans(away,team),recentForm(5),recentForm(10)],
      margin:cornerPercentages(venue.map(row => margin(row.full)),value => 2 - Math.max(-2,Math.min(2,value)),5),
      fullSpread:atLine(venue.map(row => margin(row.full)),-line?.full?.spread),
      halfSpread:atLine(halfVenue.map(row => margin(row.half)),-line?.half?.spread),
      ranks:ranks ? [rankGroup(true),rankGroup(false)] : null,
      half:cornerMeans(half,team,'half'),
      games:sample.map(row => {
        const side = row.teams.indexOf(team), other = 1 - side;
        const opponent = footballTeam(row.teams[other],'').name.split('（')[0] || '隊名待確認';
        return [day(row.start).slice(5).replace('-','/'),opponent,side,row.full[side],row.full[other],
          row.half?.[side] ?? null,row.half?.[other] ?? null];
      }),
    };
  });
  return {start:game.start,teams,asOf:latest,line,sides,baseline:cornerMeans(rows)};
}
