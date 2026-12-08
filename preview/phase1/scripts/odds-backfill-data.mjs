import {footballOddsAliases, footballTeams} from './football-catalog.mjs';
import {csvFields, csvKickoff, footballSources, goals} from './football-pregame-sources.mjs';
import {easternDay, footballKey, isKnownNbaTeam, nbaTeamKey} from './sports.mjs';

export const footballArchives = new Map([
  ...Object.entries(footballSources).map(([id,[,slug]]) => [id,slug.slice(slug.indexOf('-') + 1)]),
  ['uefa.champions','champions-league'],
]);

const london = new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',dateStyle:'short'});
const londonDay = value => london.format(new Date(value));
const sameScore = (a,b) => Array.isArray(a) && a.length === 2 && a[0] === b?.[0] && a[1] === b?.[1];
export const isQuarterLine = value => Number.isFinite(value) && Number.isInteger(value * 4);
const number = value => /^[+-]?\d+(?:\.\d+)?$/.test(value ?? '') ? Number(value) : null;

export function historicalQuote(record, market) {
  for (const phase of ['close','open']) {
    const row = record?.international?.[phase];
    const line = row?.[market];
    if (isQuarterLine(line) && (market !== 'total' || line >= 0) && !row.suspended?.includes(market)) {
      return {line,phase,source:record.marketSources?.[market] ?? record.source ?? record.international.source,prices:row[market+'Price']};
    }
  }
  return null;
}

export function sameBackfillFixture(saved, game) {
  return !!saved && !!game && String(saved.id) === String(game.id) && saved.league === game.league &&
    Date.parse(saved.start) === Date.parse(game.start) && saved.home === game.home && saved.away === game.away &&
    sameScore(saved.score,game.score);
}

export const historicalMarket = (live, backfill, market) =>
  historicalQuote(live,market) ?? (backfill?.lineKind === 'main' ? historicalQuote(backfill,market) : null);

export function footballFinals(history, league, now = Infinity) {
  const seen = new Set();
  return Object.entries(history).flatMap(([key,row]) => {
    if (!key.startsWith(league + '/') || row.stage === 'qualifying' || row.neutral ||
        !(Date.parse(row.start) < +now) || row.teams?.length !== 2 || row.teams[0] === row.teams[1] ||
        row.score?.length !== 2 || !row.score.every(value => Number.isInteger(value) && value >= 0)) return [];
    const [home,away] = row.teams.map(String);
    const identity = [Date.parse(row.start),home,away].join('/');
    if (seen.has(identity)) return [];
    seen.add(identity);
    return [{id:key.split('/')[1],league,start:row.start,away,home,score:row.score.toReversed()}];
  });
}

const aliases = new Map(Object.entries(footballOddsAliases.english).map(([name,key]) => [footballKey(name),footballKey(key)]));
for (const [name,key] of Object.entries({
  'rcd espanyol':'espanyol', 'fsv mainz 05':'mainz', 'ca osasuna':'osasuna', 'elche cf':'elche',
  'real racing club de santander':'racing santander', 'atalanta bc':'atalanta', 'fc schalke 04':'schalke 04',
  'rc lens':'lens', 'sporting lisbon':'sporting cp', 'slavia praha':'slavia prague',
  'sk slovan bratislava':'slovan bratislava', 'bodo glimt':'bodo glimt', lask:'lask linz',
})) aliases.set(footballKey(name),footballKey(key));
const clubKey = name => aliases.get(footballKey(name)) ?? footballKey(name);

export function footballTeamLookup(games) {
  const teams = new Map();
  for (const id of new Set(games.flatMap(row => [row.home,row.away]))) {
    const club = footballTeams[id];
    for (const name of [club?.english,club?.sourceName].filter(Boolean)) {
      const key = clubKey(name);
      if (!teams.has(key)) teams.set(key,new Set());
      teams.get(key).add(id);
    }
  }
  return name => {
    const matches = teams.get(clubKey(name));
    return matches?.size === 1 ? [...matches][0] : null;
  };
}

const csvMarkets = new Map([['AH',['spread','home','away']],['OU',['total','over','under']]]);
const requiredColumns = ['match_url','date_uk','kickoff_uk','home','away','ft_home','ft_away','market',
  'season','line','main_line_at_close','open_1','open_2','close_1','close_2','opening'];

export function parseFootballArchive(text, season) {
  const [header,...lines] = text.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  const columns = csvFields(header);
  if (!requiredColumns.every(key => columns.includes(key))) throw new Error('足球盤口 CSV 欄位有缺漏');
  const indexes = Object.fromEntries(columns.map((name,i) => [name,i]));
  const games = new Map();
  for (const line of lines) {
    const values = csvFields(line);
    const get = key => values[indexes[key]]?.trim();
    if (get('season') !== season || get('main_line_at_close') !== '1') continue;
    const market = csvMarkets.get(get('market'));
    if (!market) continue;
    const [kind,first,second] = market;
    const [year,month,day] = get('date_uk').split('-');
    const wallTime = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?::\d\d)?$/.exec(get('kickoff_uk'));
    const date = new Date(get('date_uk') + 'T00:00:00Z');
    const validDate = Number.isFinite(+date) && date.toISOString().slice(0,10) === wallTime?.[1];
    const start = validDate ? csvKickoff([day,month,year].join('/'),wallTime[2]) : null;
    const score = [goals(get('ft_away')),goals(get('ft_home'))];
    const value = number(get('line'));
    const id = get('match_url');
    if (!id || !start || score.includes(null) || !isQuarterLine(value) || (kind === 'total' && value < 0)) continue;
    const fixture = {start,home:get('home'),away:get('away'),score};
    if (!games.has(id)) games.set(id,{...fixture,quotes:{},invalid:false});
    const game = games.get(id);
    if (['start','home','away'].some(key => game[key] !== fixture[key]) ||
        !sameScore(game.score,score) || Object.hasOwn(game.quotes,kind)) {
      game.invalid = true;
      continue;
    }
    const prices = phase => Object.fromEntries([[first,number(get(phase+'_1'))],[second,number(get(phase+'_2'))]]
      .filter(([,price]) => price > 1));
    const close = prices('close'), open = prices('open');
    // The indicator identifies the closing main line only. The first seen price can be an alternate.
    if (!Object.keys(close).length) continue;
    game.quotes[kind] = {line:value,close,...(get('opening') === 'true' && Object.keys(open).length ? {open} : {})};
  }
  return [...games.values()];
}

export function matchArchive(rows, games, lookup, calendar) {
  const key = (date,away,home) => [date,away,home].join('/');
  const local = Map.groupBy(games,game => key(calendar(game.start),game.away,game.home));
  const matched = new Map(), conflicts = [], blocked = new Set();
  for (const row of rows) {
    const [away,home] = [row.away,row.home].map(lookup);
    const possible = away && home ? local.get(key(row.date ?? calendar(row.start),away,home)) ?? [] : [];
    const game = possible.length === 1 ? possible[0] : null;
    let reason;
    if (!away || !home) reason = 'unknown_team';
    else if (!possible.length) reason = 'no_fixture';
    else if (!game) reason = 'ambiguous_fixture';
    else if (!row.score) reason = 'missing_score';
    else if (!sameScore(row.score,game.score)) reason = 'score_mismatch';
    else if (row.invalid || matched.has(game.id) || blocked.has(game.id)) reason = 'source_conflict';
    if (reason) {
      if (game) {
        blocked.add(game.id);
        matched.delete(game.id);
      }
      conflicts.push({start:row.start ?? row.date,away:row.away,home:row.home,score:row.score,
        ...(game ? {id:game.id,localScore:game.score} : {}),reason});
    }
    else matched.set(game.id, {game,quotes:row.quotes});
  }
  return {matched,conflicts};
}

export const matchFootballArchive = (rows,games,lookup = footballTeamLookup(games)) =>
  matchArchive(rows,games,lookup,londonDay);

export const footballFixtureKey = (start,away,home) => [londonDay(start),away,home].join('/');

export function nbaFinalsFromTipoff(history, now = Infinity) {
  return Object.entries(history?.games ?? {}).flatMap(([id,row]) => {
    const [away,home] = row.teams ?? [];
    const score = row.totals?.map(side => side[0]);
    if (!(Date.parse(row.start) < +now) || !isKnownNbaTeam(away) || !isKnownNbaTeam(home) || away === home ||
        score?.length !== 2 || score[0] === score[1] ||
        !score.every(value => Number.isInteger(value) && value > 0)) return [];
    return [{id,league:'nba',start:row.start,away,home,score}];
  });
}

export const matchNbaArchive = (rows,games) =>
  matchArchive(rows,games,code => isKnownNbaTeam(code) ? code : null,easternDay);

const americanPrice = value => {
  const price = number(value);
  return Math.abs(price ?? 0) >= 100 ? Math.round((1 + (price > 0 ? price / 100 : -100 / price)) * 10000) / 10000 : null;
};
const columnsIn = (html,tag) => [...html.matchAll(new RegExp('<'+tag+'\\b[^>]*>([\\s\\S]*?)</'+tag+'>','g'))]
  .map(match => match[1].trim());
const scoresIn = teams => [...teams.matchAll(/<span\b[^>]*>\s*(\d+)\s*<\/span>/g)].map(match => Number(match[1]));
const cardMarker = /<div\b[^>]*x-data="\{ open: false, period: 'full' \}"/g;

export function parseNbaClosingPage(html,date,provider = 'Pinnacle') {
  if (!/<h1\b[^>]*>\s*Closing Lines\s*<\/h1>/.test(html) ||
      !html.includes('value="'+date+'"')) throw new Error('NBA 終盤頁的標題或日期不符');
  return html.split(cardMarker).slice(1).flatMap(card => {
    const header = card.split('</button>',1)[0];
    if (!/>\s*NBA\s*<\/span>/.test(header)) return [];
    const teams = [...header.matchAll(/\/team_logos\/nba\/([a-z]{2,3})\.[^"]+"[^>]*>\s*([^<]+)<\/span>/g)];
    if (teams.length !== 2) return [];
    const [away,home] = teams.map(match => nbaTeamKey(match[1].toUpperCase()));
    const score = [scoresIn(header.slice(teams[0].index,teams[1].index))[0],
      scoresIn(header.slice(teams[1].index))[0]];
    const table = card.match(/x-show="period === 'full'"[^>]*>\s*(<table\b[\s\S]*?<\/table>)/)?.[1];
    if (!table) return [];
    const index = columnsIn(table,'th').indexOf(provider);
    if (index <= 0) return [];
    const rows = columnsIn(table,'tr').map(row => columnsIn(row,'td'));
    const get = label => rows.find(cells => cells[0] === label)?.[index];
    const [awayName,homeName] = teams.map(match => match[2].trim());
    const awayLine = number(get(awayName + ' Spread')), homeLine = number(get(homeName + ' Spread'));
    const total = number(get('Total'));
    const quote = (line,prices) => ({line,close:Object.fromEntries(Object.entries(prices)
      .map(([side,price]) => [side,americanPrice(price)]).filter(([,price]) => price !== null))});
    const quotes = {};
    if (isQuarterLine(homeLine) && awayLine === -homeLine) {
      quotes.spread = quote(homeLine,{home:get(homeName + ' Sprd Odds'),away:get(awayName + ' Sprd Odds')});
    }
    if (isQuarterLine(total) && total > 0) quotes.total = quote(total,{over:get('Over Odds'),under:get('Under Odds')});
    return [{date,away,home,score:score.every(Number.isInteger) ? score : null,quotes}];
  });
}

export const steamLeagues = new Map([
  ['eng.1','soccer_epl'], ['esp.1','soccer_spain_la_liga'], ['ita.1','soccer_italy_serie_a'],
  ['ger.1','soccer_germany_bundesliga'], ['fra.1','soccer_france_ligue_one'],
  ['uefa.champions','soccer_uefa_champs_league'], ['uefa.europa','soccer_uefa_europa_league'],
]);

export function parseSteamClosing(payload) {
  if (!Array.isArray(payload.matches)) throw new Error('足球終盤頁缺少比賽列表');
  return payload.matches.flatMap(row => {
    const start = row.kickoff_time && row.kickoff_time + 'Z';
    if (!Number.isFinite(Date.parse(start)) || !row.away_team || !row.home_team || !/^[a-f0-9]{32}$/.test(row.match_id)) return [];
    const quotes = {};
    for (const [kind,raw,fields] of [
      ['spread',row.asian_handicap,{home:'close_home_price',away:'close_away_price'}],
      ['total',row.totals,{over:'close_over_price',under:'close_under_price'}],
    ]) {
      const minutes = (Date.parse(start)-Date.parse(raw?.captured_at + 'Z'))/60000;
      if (!isQuarterLine(raw?.close_line) || (kind === 'total' && raw.close_line < 0) || !(minutes > 0 && minutes <= 30)) continue;
      const close = Object.fromEntries(Object.entries(fields)
        .map(([side,field]) => [side,raw[field]]).filter(([,price]) => Number.isFinite(price) && price > 1));
      if (Object.keys(close).length) quotes[kind] = {line:raw.close_line,close,capturedAt:raw.captured_at + 'Z'};
    }
    return [{sourceId:row.match_id,start,away:row.away_team,home:row.home_team,quotes}];
  });
}

export function steamFinal(summary, sourceId) {
  const score = [goals(summary.score?.away),goals(summary.score?.home)];
  return summary.match_id === sourceId && summary.finished === true && !score.includes(null) ? score : null;
}
