import catalog from '../data/football-xg-ids.json' with { type:'json' };
import { fotmobPage } from './sports.mjs';
import { matchXg, plain } from './football-pregame-sources.mjs';
import { footballSeason } from './football-pregame.mjs';

export const fotmobBrowser = { headers:{ 'User-Agent':
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' } };

export function fotmobMatchXg(page) {
  const groups = page?.content?.stats?.Periods?.All?.stats;
  if (!Array.isArray(groups)) return null;
  for (const group of groups) {
    if (!Array.isArray(group?.stats)) continue;
    const row = group.stats.find(stat => stat?.key === 'expected_goals');
    if (!row) continue;
    const homeXg = matchXg(row.rawStats?.[0]?.value);
    const awayXg = matchXg(row.rawStats?.[1]?.value);
    return homeXg === null || awayXg === null ? null : { homeXg, awayXg };
  }
  return null;
}

function fotmobIndex(page, year, teams, ids, asOf) {
  const season = page?.stats?.seasonStatLinks?.find(row => row.Name === `${year}/${year + 1}`)?.TournamentId;
  const fixtures = page?.fixtures?.allMatches;
  if (!/^\d+$/.test(String(season)) || !Array.isArray(fixtures)) return null;
  const matches = new Map();
  for (const row of fixtures) {
    const { id, status } = row;
    if (!/^\d+$/.test(String(id)) || !status?.finished || status.cancelled || status.awarded ||
        !(Date.parse(status.utcTime) < asOf) || footballSeason(status.utcTime) !== year) continue;
    const homeId = teams[row.home?.id], awayId = teams[row.away?.id];
    if (!homeId || !awayId || (!ids.has(String(homeId)) && !ids.has(String(awayId)))) continue;
    matches.set(String(id),{ homeId:String(homeId), awayId:String(awayId), start:status.utcTime });
  }
  return { season, matches };
}

function fotmobCounts(payload, teamIds) {
  const rows = payload?.TopLists?.[0]?.StatList;
  if (!Array.isArray(rows)) return null;
  return Object.fromEntries(rows.flatMap(row => {
    const id = teamIds[row.TeamId], played = Number(row.MatchesPlayed);
    return id && Number.isInteger(played) && played >= 5 ? [[id,played]] : [];
  }));
}

function average(played, goals, conceded) {
  const xg = goals / played, xga = conceded / played;
  return xg > 0 && xga > 0 ? { played, xg, xga } : null;
}

export function xgscoreTotals(html, teams) {
  const table = html.match(/<table\b[^>]*class="[^"]*\bxgs-xg-standings-table\b[^"]*"[^>]*>([\s\S]*?)<\/table>/i)?.[1];
  if (!table) return null;
  const header = table.match(/<thead\b[^>]*>([\s\S]*?)<\/thead>/i)?.[1] ?? '';
  const headings = [...header.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(([,cell]) => plain(cell));
  const [mp,xg,xga] = ['MP','xG','xGC'].map(key => headings.indexOf(key));
  if ([mp,xg,xga].includes(-1)) return null;
  return Object.fromEntries([...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].flatMap(([,row]) => {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)]
      .map(([,cell]) => plain(cell.replace(/<strong\b[^>]*>[\s\S]*?<\/strong>/gi,'')));
    const id = Object.hasOwn(teams,cells[1]) ? teams[cells[1]] : null;
    const played = Number(cells[mp]);
    if (!id || !Number.isInteger(played) || played < 5 || !cells[xg] || !cells[xga]) return [];
    const goals = Number(cells[xg]), conceded = Number(cells[xga]);
    if (matchXg(goals / played) === null || matchXg(conceded / played) === null) return [];
    return [[id,{ season:average(played,goals,conceded), home:null, away:null, recent:null }]];
  }));
}

function teamMatches(rows, id) {
  return rows.filter(row => row.homeId === id || row.awayId === id)
    .toSorted((a,b) => Date.parse(b.start) - Date.parse(a.start));
}

function teamAverages(rows, id) {
  function summarize(matches, minimum) {
    if (matches.length < minimum) return null;
    let scored = 0, conceded = 0;
    for (const row of matches) {
      const home = row.homeId === id;
      scored += home ? row.homeXg : row.awayXg;
      conceded += home ? row.awayXg : row.homeXg;
    }
    return average(matches.length,scored,conceded);
  }
  return { season:summarize(rows,5), home:summarize(rows.filter(row => row.homeId === id),3),
    away:summarize(rows.filter(row => row.awayId === id),3), recent:summarize(rows.slice(0,5),5) };
}

function seasonSources({ league, year, games, asOf, request, csv, cache, budget, config }) {
  const ids = new Set(games.flatMap(game => [game.away.id,game.home.id]).filter(Boolean).map(String));
  if (games.some(game => !game.away.id || !game.home.id)) return null;
  const { fotmob, xgscore } = config;
  const prefix = `${league}.football.xg.`;
  const get = (item, source, url, decode, parse, options) =>
    request(prefix + item,source,url,decode,parse,options,1).then(result => result.data);
  const overview = 'overview.' + year, table = 'table.' + year;
  const aggregate = (rows, covered) => {
    const byTeam = [...ids].map(id => [id,teamMatches(rows,id)]);
    return byTeam.every(([id,rows]) => rows.length >= 5 && covered(id,rows.length))
      ? Object.fromEntries(byTeam.map(([id,rows]) => [id,teamAverages(rows,id)])) : null;
  };
  async function fromFotmob() {
    const index = await get(overview,'FotMob',
      `https://www.fotmob.com/leagues/${fotmob.leagueId}/overview/${fotmob.slug}`,
      fotmobPage,page => fotmobIndex(page,year,fotmob.teams,ids,asOf),fotmobBrowser);
    if (!index) return null;
    const totals = ['expected_goals_team','expected_goals_conceded_team'].map(stat => get(stat + '.' + year,'FotMob',
      `https://data.fotmob.com/stats/${fotmob.leagueId}/season/${index.season}/${stat}.json`,
      JSON.parse,payload => fotmobCounts(payload,fotmob.teams),fotmobBrowser));
    const pending = [...index.matches].filter(([id]) => !Object.hasOwn(cache,id)).slice(0,budget.remaining);
    budget.remaining -= pending.length;
    const [counts] = await Promise.all([Promise.all(totals),Promise.all(pending.map(async ([id,row]) => {
      const data = await get('match.' + id,'FotMob',`https://www.fotmob.com/match/${id}`,fotmobPage,
        page => String(page?.general?.matchId) === id ? fotmobMatchXg(page) : null,fotmobBrowser);
      if (data) cache[id] = { ...row, ...data };
    }))]);
    const rows = [...index.matches.keys()].flatMap(id => Object.hasOwn(cache,id) ? [cache[id]] : []);
    return aggregate(rows,(id,length) => counts.every(count => count?.[id] === length));
  }
  async function fromCsv() {
    const rows = (await csv(year) ?? []).filter(row => row.homeXg !== undefined && Date.parse(row.start) < asOf);
    return aggregate(rows,() => true);
  }
  async function fromXgscore() {
    // 聯賽表網址無法指定賽季。
    if (year !== footballSeason(asOf)) return null;
    const result = await get(table,'xGscore',`https://xgscore.io/xg-statistics/${xgscore.path}`,
      html => html,html => xgscoreTotals(html,xgscore.teams));
    return [...ids].every(id => result?.[id]) ? result : null;
  }
  return { year, selection:prefix + year, sources:xgscore ? [
    [prefix + overview,fromFotmob], [`${league}.football.csv.${year}`,fromCsv], [prefix + table,fromXgscore],
  ] : [[prefix + overview,fromFotmob]] };
}

export async function collectFootballXg({ league, batches, asOf, request, csv, cacheFor }) {
  const config = catalog.leagues[league];
  if (!config || !batches.size) return new Map();
  const budget = { remaining:40 };
  const seasons = [...batches].map(([year,games]) =>
    seasonSources({ league, year, games, asOf, request, csv, cache:cacheFor(year), budget, config }));
  if (seasons.some(season => !season)) return new Map();
  for (const index of seasons[0].sources.keys()) {
    const results = await Promise.all(seasons.map(season => season.sources[index][1]()));
    if (!results.every(Boolean)) continue;
    return new Map(seasons.map(({year,selection,sources},i) => {
      request.recordSelection?.(sources[index][0],selection);
      return [year,results[i]];
    }));
  }
  return new Map();
}

export function gameXg(game, teams) {
  if (!teams) return null;
  return [game.away,game.home].map((team,index) => {
    const { season, home, away, recent } = teams[team.id];
    return { season, venue:index ? home : away, recent };
  });
}
