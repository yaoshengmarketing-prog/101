import {mkdir} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {parseArgs} from 'node:util';
import {csvFields} from './football-pregame-sources.mjs';
import catalog from '../data/team-names.json' with {type:'json'};
import {day,easternDay} from './sports.mjs';
import {footballArchives, footballFinals, footballFixtureKey, footballTeamLookup, historicalQuote,
  matchFootballArchive, matchNbaArchive, nbaFinalsFromTipoff, parseFootballArchive, parseNbaClosingPage,
  parseSteamClosing, sameBackfillFixture, steamFinal, steamLeagues} from './odds-backfill-data.mjs';
import {cachedBackfillRequest, readBackfillJson, writeBackfillJson} from './odds-backfill-fetch.mjs';

export const season = 2026;
const dataDirectory = fileURLToPath(new URL('../data/',import.meta.url));
const marketNames = ['spread','total'];
const sampleStart = '2026-10-24', sampleEnd = '2026-10-31';
const nbasample = 'https://huggingface.co/datasets/minmaxxxer/pinnacle-closing-lines-nba-nhl/resolve/main/pinnacle_closing_lines_nba_nhl_2026_10.csv';
const credits = {
  'oddshistory-pinnacle':'https://oddshistory.io/downloads',
  'steamwatch-pinnacle':'https://www.steamwatch.io/closing-lines',
  'isportsbetting-pinnacle':'https://www.isportsbetting.com/closing-lines/',
};
const backfillLeagues = [...footballArchives.keys(),'nba'];
// 這三個賽事的大小主線在來源交叉核對時同線率偏低。
const strictTotals = new Set(['esp.1','ita.1','uefa.champions']);
const comparisonKey = (start,away,home) => [easternDay(start),away,home].join('/');
const sampleName = new Map(Object.entries(catalog.nba).map(([id,row]) => [row.english,id]));
sampleName.set('Los Angeles Clippers','LAC');

export function nbaSampleTotals(text) {
  const [header,...lines] = text.trim().split(/\r?\n/).map(csvFields);
  const columns = ['league','start_time_utc','away_team','home_team','total_close_line'].map(key => header.indexOf(key));
  if (columns.includes(-1)) throw new Error('NBA 核對樣本欄位有缺漏');
  const rows = lines.flatMap(row => {
    const [league,start,away,home,total] = columns.map(i => row[i]);
    if (league !== 'NBA' || !Number.isFinite(Date.parse(start)) || !sampleName.has(away) || !sampleName.has(home) ||
        !total || !Number.isFinite(Number(total))) return [];
    return [{key:comparisonKey(start,sampleName.get(away),sampleName.get(home)),start,total:Number(total)}];
  });
  return Map.groupBy(rows,row => row.key);
}

async function nbaQuotes(games,request,notes) {
  const dates = [...new Set(games.map(game => easternDay(game.start)))].sort();
  let sample = new Map(), sampleReady = true;
  if (games.some(game => game.start.slice(0,10) >= sampleStart && game.start.slice(0,10) <= sampleEnd)) {
    try { sample = nbaSampleTotals((await request(nbasample,'text/csv',30*86400000)).body); }
    catch (error) { sampleReady = false; notes.push(error.message); }
  }
  const byId = new Map();
  for (const date of dates) {
    const url = credits['isportsbetting-pinnacle']+'?date='+date+'&sport=NBA';
    let response;
    try { response = await request(url,'text/html'); }
    catch (error) { notes.push(error.message); break; }
    const rows = parseNbaClosingPage(response.body,date);
    const {matched,conflicts} = matchNbaArchive(rows,games);
    notes.push(...conflicts.filter(row => row.reason !== 'no_fixture'));
    for (const [id,{game,quotes}] of matched) {
      const inSample = game.start.slice(0,10) >= sampleStart && game.start.slice(0,10) <= sampleEnd;
      const reference = sample.get(comparisonKey(game.start,game.away,game.home));
      if ((!sampleReady && inSample) || (reference?.length === 1 && quotes.total && reference[0].total !== quotes.total.line)) {
        delete quotes.total;
      }
      byId.set(id,Object.fromEntries(Object.entries(quotes).map(([kind,quote]) =>
        [kind,{...quote,source:'isportsbetting-pinnacle',fetchedAt:response.fetchedAt}])));
    }
  }
  return byId;
}

const steamApi = 'https://www.steamwatch.io/api/';
async function footballQuotes(league,targets,finals,request,notes) {
  const slug = footballArchives.get(league);
  const lookup = footballTeamLookup(finals);
  const next = String(season+1).slice(-2);
  let oddsHistory = new Map(), steam = new Map(), csvResponse, steamResponse;
  try {
    const response = await request(credits['oddshistory-pinnacle']+'/'+slug+'-'+season+'-'+next+'.csv','text/csv');
    const rows = parseFootballArchive(response.body,season+'/'+next);
    csvResponse = response;
    const {matched,conflicts} = matchFootballArchive(rows,finals,lookup);
    oddsHistory = matched;
    notes.push(...conflicts);
  } catch (error) { notes.push(error.message); }
  try {
    const response = await request(steamApi+'closing-lines/grouped?league='+steamLeagues.get(league)+'&limit=150','application/json');
    steam = Map.groupBy(parseSteamClosing(JSON.parse(response.body)),row =>
      footballFixtureKey(row.start,lookup(row.away),lookup(row.home)));
    steamResponse = response;
  } catch (error) { notes.push(error.message); }
  const results = new Map();
  if (!csvResponse || !steamResponse) return results;
  let summaryFailed = false;
  for (const game of targets) {
    const csv = oddsHistory.get(game.id)?.quotes;
    const candidates = steam.get(footballFixtureKey(game.start,game.away,game.home));
    const other = candidates?.length === 1 ? candidates[0] : null;
    if (candidates?.length > 1) notes.push({id:game.id,reason:'source_conflict'});
    const forGame = {};
    const otherQuote = kind => {
      const quote = other?.quotes[kind];
      const minutes = (Date.parse(game.start)-Date.parse(quote?.capturedAt))/60000;
      return minutes > 0 && minutes <= 30 ? quote : null;
    };
    const requiresAgreement = kind => kind === 'total' && strictTotals.has(league);
    for (const kind of game.missing) {
      if (!csv?.[kind]) continue;
      const checked = otherQuote(kind);
      if ((checked && checked.line !== csv[kind].line) || (!checked && requiresAgreement(kind))) continue;
      forGame[kind] = {...csv[kind],source:'oddshistory-pinnacle',fetchedAt:csvResponse.fetchedAt};
    }
    const eligible = game.missing.filter(kind => !csv?.[kind] && otherQuote(kind) && !requiresAgreement(kind));
    if (eligible.length && !summaryFailed) {
      try {
        const response = await request(steamApi+'fixtures/summary/'+other.sourceId,'application/json',7*86400000);
        const score = steamFinal(JSON.parse(response.body),other.sourceId);
        if (score?.every((value,i) => value === game.score[i])) {
          for (const kind of eligible) {
            forGame[kind] = {...otherQuote(kind),source:'steamwatch-pinnacle',fetchedAt:steamResponse.fetchedAt};
          }
        } else notes.push({id:game.id,start:game.start,away:other.away,home:other.home,score,localScore:game.score,
          reason:score ? 'score_mismatch' : 'missing_score'});
      } catch (error) { notes.push(error.message); summaryFailed = true; }
    }
    results.set(game.id,forGame);
  }
  return results;
}

function saveGame(game,previous,quotes) {
  const {missing,...fixture} = game;
  const international = structuredClone(previous?.international ?? {});
  const marketSources = {...previous?.marketSources};
  const phases = {...previous?.phases};
  let fetchedAt = previous?.fetchedAt;
  for (const kind of missing) {
    const quote = quotes?.[kind];
    if (!quote) continue;
    // A line marked as main at close does not establish where the main line opened.
    const phase = quote.close ? 'close' : 'open';
    const row = international[phase] ??= {};
    row[kind] = quote.line;
    if (Object.keys(quote[phase]).length) row[kind+'Price'] = quote[phase];
    marketSources[kind] = quote.source;
    phases[kind] = phase;
    if (!fetchedAt || quote.fetchedAt > fetchedAt) fetchedAt = quote.fetchedAt;
  }
  if (!Object.keys(phases).length) return previous;
  const sources = [...new Set(Object.values(marketSources))];
  return {...fixture,international,source:sources.length === 1 ? sources[0] : 'mixed',
    marketSources,phases,lineKind:'main',fetchedAt};
}

export async function runOddsBackfill({dataDir = dataDirectory, since, league,
  dryRun = false, now = new Date(), request, log = console.log,
  cacheDir = join(tmpdir(),'yuncai101-odds-backfill'),
} = {}) {
  if (league && !backfillLeagues.includes(league)) throw new Error('目前沒有可用的回補來源：'+league);
  if (since && (!/^\d{4}-\d\d-\d\d$/.test(since) || !Number.isFinite(Date.parse(since)) ||
      new Date(since).toISOString().slice(0,10) !== since)) throw new Error('--since 須為有效日期 YYYY-MM-DD');
  request ??= cachedBackfillRequest(cacheDir);
  const read = (...parts) => readBackfillJson(join(dataDir,...parts));
  const results = {};
  for (const id of league ? [league] : backfillLeagues) {
    const nba = id === 'nba', notes = [];
    const history = await read(nba ? 'nba-tipoff' : 'football-history',season+'.json');
    const finals = nba ? nbaFinalsFromTipoff(history,now) : footballFinals(history ?? {},id,now);
    const lookup = nba ? value => value : footballTeamLookup(finals);
    const name = id+'-'+season+'.json';
    const file = join(dataDir,'odds-backfill',name);
    const [prior,live] = await Promise.all([readBackfillJson(file),read('odds-history',name)]);
    const saved = new Map((prior?.games ?? []).map(row => [row.id,row]));
    const official = new Map((live?.games ?? []).map(row => [String(row.id),row]));
    const targets = finals.flatMap(game => {
      if (since && (nba ? easternDay(game.start) : day(game.start)) < since) return [];
      const raw = official.get(game.id);
      const liveGame = raw && {...raw,away:lookup(raw.away),home:lookup(raw.home)};
      const archived = sameBackfillFixture(liveGame,game) ? liveGame : null;
      const previous = saved.get(game.id);
      const backfill = sameBackfillFixture(previous,game) ? previous : null;
      if (previous && !backfill) saved.delete(game.id);
      const missing = marketNames.filter(kind => !historicalQuote(archived,kind) && !historicalQuote(backfill,kind));
      return missing.length ? [{...game,missing}] : [];
    });
    let quotes = new Map();
    if (targets.length) {
      try { quotes = nba ? await nbaQuotes(targets,request,notes) :
        await footballQuotes(id,targets,finals,request,notes); }
      catch (error) { notes.push(error.message); }
    }
    let added = 0;
    for (const game of targets) {
      const old = saved.get(game.id);
      if (!game.missing.some(kind => quotes.get(game.id)?.[kind])) continue;
      saved.set(game.id,saveGame(game,old,quotes.get(game.id)));
      added++;
    }
    const games = [...saved.values()].sort((a,b) => Date.parse(a.start)-Date.parse(b.start) || a.id.localeCompare(b.id));
    if (!dryRun && (added || games.length !== (prior?.games.length ?? 0))) {
      const sources = new Set(games.flatMap(row => Object.values(row.marketSources ?? {})));
      await mkdir(dirname(file),{recursive:true});
      await writeBackfillJson(file,{schema:1,league:id,season,
        credits:Object.fromEntries([...sources].map(source => [source,credits[source]])),games});
    }
    results[id] = {finals:finals.length,targets:targets.length,added,saved:games.length,notes};
    log(id+'：完賽 '+finals.length+'，待補 '+targets.length+'，補入 '+added+'，已存 '+games.length);
    for (const note of notes) log(typeof note === 'string' ? '::warning::'+note : JSON.stringify(note));
  }
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values} = parseArgs({options:{league:{type:'string'}, since:{type:'string'},
    'dry-run':{type:'boolean'}, 'cache-dir':{type:'string'}}});
  try {
    await runOddsBackfill({dataDir:process.env.PHASE1_DATA_DIR,league:values.league,since:values.since,
      dryRun:values['dry-run'],cacheDir:values['cache-dir']});
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
