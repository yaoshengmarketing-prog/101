import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { day, easternDay, espnGames, espnSite, isKnownNbaTeam, isNbaPlaceholder, leagues, nbaTeamKey, shift,
  nflFinal365, nflGame365Url, nflScoreCheck, nflScores365Url, keepsNflScoreVerification } from './sports.mjs';
import { footballCsv, footballSources } from './football-pregame-sources.mjs';
import { excludedGame, finalScore, findOddsHistory, nflInternationalHistory, nflTaiwanOdds } from './odds.mjs';
import {historicalMarket, sameBackfillFixture} from './odds-backfill-data.mjs';
import { COVER_MIN_SAMPLES, ledgerExcludedFixtures, loadLedgerExclusions, readLedgerFiles } from './cover-ledger.mjs';

const directory = fileURLToPath(new URL('../data/', import.meta.url));
const season = '2026-27';
const openingDay = '2026-10-20';
const sizes = { E0:20, SP1:20, I1:20, D1:18, F1:18 };
const scoreboard = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard';
const odds = 'https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/events/';
const football = 'https://www.football-data.co.uk/mmz4281/2627/';
const nflLaunch = '2026-12-07';
const nflLeague = leagues.find(league => league.id === 'nfl');
const nflCore = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/';

const envelope = data => ({ schema:1, season, ...data });
const number = value => typeof value === 'number' && Number.isFinite(value) ? value :
  typeof value === 'string' && /^[+-]?\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : null;
const scoreboardUrl = date => scoreboard + '?dates=' + date.replaceAll('-', '');
const oddsUrl = game => odds + game.id + '/competitions/' + game.competition + '/odds?lang=en&region=us';

export function gradeSide(margin, line) {
  const quarters = Math.round(line * 4);
  const halves = quarters % 2 ? [Math.floor(line * 2) / 2, Math.ceil(line * 2) / 2] : [line];
  const results = halves.map(half => Math.sign(margin + half));
  if (results.includes(1) && !results.includes(-1)) return 'wins';
  if (results.includes(-1) && !results.includes(1)) return 'losses';
  return 'pushes';
}

function buckets(keys) {
  return Object.fromEntries(keys.map(key => [key, { wins:0, losses:0, pushes:0, percent:null }]));
}

function teamStats(ids, nba = false) {
  return Object.fromEntries(ids.map(id => [id, {
    spread:buckets(['all','home','away','favorite','underdog']),
    ...(nba ? { total:buckets(['all','home','away']) } : {}),
  }]));
}

function add(stats, venue, result, group) {
  for (const key of ['all',venue,group].filter(Boolean)) {
    const bucket = stats[key];
    bucket[result]++;
    const decided = bucket.wins + bucket.losses;
    bucket.percent = decided ? Math.round(100 * bucket.wins / decided) : null;
  }
}

function addSpread(team, venue, margin, line) {
  add(team.spread,venue,gradeSide(margin,line),line < 0 ? 'favorite' : line > 0 ? 'underdog' : null);
}

const hasNbaTeams = (game,names) => game.home !== game.away &&
  [game.home,game.away].every(key => isKnownNbaTeam(key) && Object.hasOwn(names,key));

export function nbaFinals(payload, date) {
  if (!Array.isArray(payload?.events)) throw new Error('NBA 賽程格式有誤：' + date);
  return payload.events.flatMap(event => {
    const competition = event.competitions?.[0];
    const status = event.status?.type ?? competition?.status?.type;
    if (Number(event.season?.type) !== 2 || Number(event.season?.year) !== 2027 ||
        !status?.completed || /CANCEL|POSTPON|ABANDON|FORFEIT/i.test(status.name ?? '')) return [];
    const home = competition?.competitors?.find(row => row.homeAway === 'home');
    const away = competition?.competitors?.find(row => row.homeAway === 'away');
    if ([home,away].some(side => isNbaPlaceholder(side?.team,side?.id))) return [];
    const [awayKey,homeKey] = [away,home].map(side => nbaTeamKey(side?.team?.abbreviation));
    if (home?.team && away?.team && (!isKnownNbaTeam(homeKey) || !isKnownNbaTeam(awayKey))) return [];
    const score = [number(away?.score),number(home?.score)];
    if (!event.id || !competition?.id || !Number.isFinite(Date.parse(event.date)) ||
        !home?.team || !away?.team ||
        !score.every(value => Number.isInteger(value) && value >= 0)) throw new Error('NBA 完場欄位不完整：' + event.id);
    return [{ id:String(event.id), competition:String(competition.id), date, start:event.date,
      away:awayKey, home:homeKey, score }];
  });
}

function espnPoint(value) {
  return number(value?.alternateDisplayValue) ?? number(value?.american) ??
    number(value?.displayValue) ?? number(value?.value) ?? number(value);
}

export function draftKingsClose(payload) {
  if (!Array.isArray(payload?.items)) throw new Error('盤口格式有誤');
  const odds = payload.items.find(row => /draftkings/i.test(row.provider?.name ?? '') || String(row.provider?.id) === '100');
  return {
    home:espnPoint(odds?.homeTeamOdds?.close?.pointSpread),
    away:espnPoint(odds?.awayTeamOdds?.close?.pointSpread),
    total:espnPoint(odds?.close?.total),
  };
}

export function closingMarkets(pinnacle, draftKings, previous = {}) {
  const pinnacleSpread = number(pinnacle?.spread), pinnacleTotal = number(pinnacle?.total);
  const home = draftKings?.home ?? (draftKings?.away != null ? -draftKings.away : null);
  let { spread = null, total = null } = previous;
  if (pinnacleSpread !== null) spread = { home:pinnacleSpread, away:0 - pinnacleSpread, source:'pinnacle' };
  else if (spread?.source !== 'pinnacle' && home !== null) {
    spread = { home, away:draftKings?.away ?? 0 - home, source:'espn-draftkings' };
  }
  if (pinnacleTotal !== null) total = { line:pinnacleTotal, source:'pinnacle' };
  else if (total?.source !== 'pinnacle' && draftKings?.total != null) {
    total = { line:draftKings.total, source:'espn-draftkings' };
  }
  return { spread, total };
}

export function nbaRatesFromGames(games, names, excluded, fixtures) {
  const teams = teamStats(Object.keys(names).filter(isKnownNbaTeam),true);
  let count = 0;
  for (const game of games) {
    if (!hasNbaTeams(game,names) || !finalScore(game.score) || excludedGame(game,excluded,fixtures)) continue;
    count++;
    const [away,home] = game.score;
    const margin = home - away;
    if (Number.isFinite(game.spread?.home) && Number.isFinite(game.spread?.away)) {
      addSpread(teams[game.home],'home',margin,game.spread.home);
      addSpread(teams[game.away],'away',-margin,game.spread.away);
    }
    if (Number.isFinite(game.total?.line)) {
      const result = gradeSide(home + away,-game.total.line);
      add(teams[game.home].total,'home',result);
      add(teams[game.away].total,'away',result);
    }
  }
  return envelope({ games:count, teams });
}

export function footballLeagueRates(csv, division, names, excluded, fixtures) {
  const games = footballCsv(csv,division,{closingOnly:true});
  if (!games) throw new Error('足球 CSV 缺少終盤或比分欄位：' + division);
  const ids = new Set(games.flatMap(row => [row.homeId,row.awayId]));
  if (ids.size !== sizes[division] ||
      [...ids].some(id => !names[id]?.english || !/\p{Script=Han}/u.test(names[id]?.taiwan ?? ''))) {
    throw new Error('足球 CSV 隊數或隊名對照有誤：' + division);
  }
  const teams = teamStats([...ids].sort());
  let settled = 0, available = 0;
  const seen = new Set();
  for (const row of games) {
    const key = row.homeId + '/' + row.awayId;
    if (seen.has(key) || row.homeId === row.awayId) throw new Error(division + ' 賽事重複：' + key);
    seen.add(key);
    if (row.spread === null) continue;
    available++;
    if (excludedGame(row,excluded,fixtures)) continue;
    const margin = row.homeGoals - row.awayGoals;
    addSpread(teams[row.homeId],'home',margin,row.spread);
    addSpread(teams[row.awayId],'away',-margin,-row.spread);
    settled++;
  }
  if (!available) throw new Error('足球 CSV 無可結算的終盤：' + division);
  return { games:settled, teams };
}

async function readJson(file) {
  try { return JSON.parse(await readFile(file,'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function writeChanged(file, content) {
  const previous = await readFile(file,'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (previous === content) return;
  const temp = file + '.' + process.pid + '.tmp';
  await writeFile(temp,content);
  await rename(temp,file);
}

const jsonText = value => JSON.stringify(value) + '\n';

async function fetchPublic(url, fetcher, type) {
  // 發生暫時性網路錯誤時再試一次。兩次都失敗就保留上一版。
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetcher(url, {
        headers:{ 'User-Agent':'Mozilla/5.0 (compatible; Yuncai101Phase1/1.0)' },
        signal:AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response[type]();
    } catch (error) {
      if (attempt === 1) throw new Error(url + '：' + error.message,{cause:error});
    }
  }
}

async function eachBatch(items, visit) {
  for (let index = 0; index < items.length; index += 6) {
    await Promise.all(items.slice(index,index + 6).map(visit));
  }
}

async function buildNba({ dataDir, target, now, names, fetcher, exclusions, ledgers }) {
  const cacheFile = join(target,'nba-games.json');
  const [prior,archive,backfill] = await Promise.all([
    readJson(cacheFile), readJson(join(dataDir,'odds-history','nba-2026.json')),
    readJson(join(dataDir,'odds-backfill','nba-2026.json')),
  ]);
  if (prior && (prior.schema !== 1 || prior.season !== season || !/^\d{4}-\d{2}-\d{2}$/.test(prior.through) ||
      !Array.isArray(prior.games) || !prior.games.length)) throw new Error('NBA 快取格式有誤');
  const cached = new Map((prior?.games ?? []).filter(game => hasNbaTeams(game,names.nba)).map(game => [game.id,game]));
  const history = archive?.games ?? [];
  const fallback = new Map((backfill?.games ?? []).map(game => [game.id,game]));
  const stored = new Map(history.map(game => [String(game.id),game]));
  const today = day(now);
  const recent = shift(today,-1);
  const start = prior ? [openingDay,shift(prior.through,-1)].sort().at(-1) : openingDay;
  const days = [];
  for (let date = start; date <= today; date = shift(date,1)) days.push(date);
  const games = new Map(cached);
  await eachBatch(days,async date => {
    const payload = await fetchPublic(scoreboardUrl(date),fetcher,'json');
    for (const game of nbaFinals(payload,date)) {
      if (hasNbaTeams(game,names.nba)) games.set(game.id,game);
    }
  });
  if (!games.size) throw new Error('NBA 無完場賽事');
  const ordered = [...games.values()].sort((a,b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  await eachBatch(ordered,async game => {
    const match = stored.get(game.id) ?? findOddsHistory(history,{...game,away:{key:game.away},home:{key:game.home}});
    // 舊版盤口歷史沒有記來源。保留舊紀錄，新版只優先使用已保存的平博盤口。
    const live = !match?.international?.source || match.international.source === 'pinnacle' ? match : null;
    const candidate = fallback.get(game.id);
    const repaired = sameBackfillFixture(candidate,{...game,league:'nba'}) ? candidate : null;
    const quotes = Object.fromEntries(['spread','total'].map(market =>
      [market,historicalMarket(live,repaired,market)]));
    const previous = cached.get(game.id);
    const required = kind => !quotes[kind] && previous?.[kind]?.source !== 'pinnacle' &&
      (!previous?.[kind] || game.date >= recent);
    const espn = required('spread') || required('total') ?
      draftKingsClose(await fetchPublic(oddsUrl(game),fetcher,'json')) : null;
    const lines = closingMarkets(null,espn,previous);
    if (quotes.spread) {
      const {line,source = 'pinnacle'} = quotes.spread;
      lines.spread = {home:line,away:0-line,source};
    }
    if (quotes.total) {
      const {line,source = 'pinnacle'} = quotes.total;
      lines.total = {line,source};
    }
    Object.assign(game,lines);
  });
  const result = nbaRatesFromGames(ordered,names.nba,exclusions.get('nba'),ledgerExcludedFixtures(ledgers,'nba'));
  if (!ordered.some(game => game.spread) || !ordered.some(game => game.total)) throw new Error('NBA 無可結算的終盤');
  // 以單場為一行，方便追蹤終盤修正與來源切換。
  const cache = JSON.stringify(envelope({ through:[prior?.through ?? today,today].sort().at(-1) })).slice(0,-1) +
    ',"games":[\n' + ordered.map(game => JSON.stringify(game)).join(',\n') + '\n]}\n';
  await writeChanged(cacheFile,cache);
  await writeChanged(join(target,'nba.json'),jsonText(result));
  return result;
}

export function nflRatesFromGames(games, names, year, excluded, fixtures) {
  const markets = {international:teamStats(Object.keys(names),true)};
  const eligible = Object.fromEntries(Object.keys(names).map(key => [key,{all:0,home:0,away:0}]));
  const grade = value => value > 0 ? 'wins' : value < 0 ? 'losses' : 'pushes';
  let count = 0;
  for (const game of games) {
    if (!finalScore(game.score)) continue;
    for (const side of ['away','home']) {
      const team = eligible[game[side].key];
      if (!team) throw new Error('NFL 隊名未對照：' + game.id);
      team.all++;
      team[side]++;
    }
    if (excludedGame(game,excluded,fixtures) || day(game.start) >= nflLaunch && game.scoreCheck !== 'verified') continue;
    count++;
    for (const [kind, teams] of Object.entries(markets)) {
      const {spread,total} = game[kind] ?? {};
      const hasSpread = Number.isFinite(spread?.home) && Number.isFinite(spread?.away);
      const hasTotal = Number.isFinite(total?.line);
      const [away,home] = game.score;
      for (const [index,side] of ['away','home'].entries()) {
        const team = teams[game[side].key];
        if (!team) throw new Error('NFL 隊名未對照：' + game.id);
        if (hasSpread) {
          const line = spread[side];
          add(team.spread,side,grade((home-away)*(index ? 1 : -1)+line),line < 0 ? 'favorite' : line > 0 ? 'underdog' : null);
        }
        if (hasTotal) add(team.total,side,grade(home+away-total.line));
        if ([spread,total].some(row => row?.source === 'espn-draftkings')) team.draftKings = true;
      }
    }
  }
  const teams = Object.fromEntries(Object.keys(names).map(key => [key,Object.fromEntries(Object.entries(markets).map(([kind,rows]) => {
    const team = rows[key];
    team.coverage = {};
    for (const market of ['spread','total']) {
      const group = team[market];
      const coverage = field => {
        const samples = group[field];
        const games = eligible[key][field];
        return games > 0 && (samples.wins + samples.losses + samples.pushes)*5 >= games*4;
      };
      team.coverage[market] = Object.fromEntries(Object.entries(group).map(([field,bucket]) => {
        if (bucket.wins + bucket.losses < COVER_MIN_SAMPLES) bucket.percent = null;
        // 缺盤的場次不能判定讓分或受讓，這兩組沿用全場地涵蓋率。
        return [field,coverage(Object.hasOwn(eligible[key],field) ? field : 'all')];
      }));
    }
    return [kind,team];
  }))]));
  return { schema:1, season:year, games:count, teams };
}

export async function buildNfl({ dataDir, target, now, names, fetcher, exclusions, ledgers = [] }) {
  const today = easternDay(now);
  const year = Number(today.slice(0,4)) - (Number(today.slice(5,7)) < 7 ? 1 : 0);
  const cacheFile = join(target,'nfl-games.json');
  const [cache,taiwan,pinnacle] = await Promise.all([
    readJson(cacheFile), readJson(join(dataDir,'odds-history','nfl-' + year + '.json')),
    readJson(join(dataDir,'odds-history',nflInternationalHistory(year))),
  ]);
  const prior = cache?.season === year ? cache : null;
  const cached = new Map((prior?.games ?? []).map(game => [game.id,game]));
  const games = new Map(cached);
  // ESPN 的 NFL scoreboard 不接受日期區間（會回 HTTP 400），改用「賽季＋週次」逐週抓取。
  // 有上一版快取時，從上一版最後一週的前一週開始，補抓可能更正的比分。
  const firstWeek = prior?.week ? Math.max(1,prior.week - 1) : 1;
  let lastWeek = prior?.week ?? 1;
  for (let week = firstWeek; week <= 18; week++) {
    const payload = await fetchPublic(espnSite + '/football/nfl/scoreboard?dates=' + year + '&seasontype=2&week=' + week + '&limit=100',fetcher,'json');
    const rows = espnGames(payload,nflLeague).filter(game => game.season === year);
    for (const game of rows) {
      if (game.status === 'final' && finalScore(game.score)) games.set(game.id,game);
      else games.delete(game.id);
    }
    if (rows.some(game => easternDay(game.start) <= today)) lastWeek = week;
    if (rows.length && rows.every(game => easternDay(game.start) > today)) break;
  }
  const ordered = [...games.values()].sort((a,b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  if (!ordered.length && prior?.games.length) throw new Error('NFL 無完場賽事');
  const scoreboard365 = new Map();
  const optionalJson = url => fetchPublic(url,fetcher,'json').catch(() => null);
  await eachBatch(ordered,async game => {
    const kickoff = day(game.start);
    const cachedGame = cached.get(game.id);
    const saved = findOddsHistory(pinnacle?.games ?? [],game)?.international;
    const pin = saved?.source === 'pinnacle' ? saved.close : null;
    const prelaunch = kickoff < nflLaunch;
    const previous = prelaunch ? Object.fromEntries(['spread','total'].flatMap(field => {
      const row = cachedGame?.international?.[field];
      return row?.source === 'espn-draftkings' ? [[field,row]] : [];
    })) : {};
    const missing = ['spread','total'].some(field => number(pin?.[field]) === null && !previous[field]);
    const dk = prelaunch && missing ? await optionalJson(nflCore + game.id + '/competitions/' + game.competitionId + '/odds?lang=en&region=us') : null;
    game.international = closingMarkets(pin,dk ? draftKingsClose(dk) : null,previous);
    game.taiwan = prelaunch ? null : closingMarkets(nflTaiwanOdds(taiwan?.games ?? [],game),null);
    if (game.taiwan?.spread) game.taiwan.spread.source = 'taiwan';
    if (game.taiwan?.total) game.taiwan.total.source = 'taiwan';
    if (prelaunch) return;
    if (keepsNflScoreVerification(game,cachedGame)) {
      game.scoreCheck = cachedGame.scoreCheck;
      return;
    }
    const hasMarket = game.international.spread || game.international.total;
    if (!hasMarket && cachedGame?.scoreCheck !== 'verified') { game.scoreCheck = 'pending'; return; }
    if (!scoreboard365.has(kickoff)) scoreboard365.set(kickoff,optionalJson(nflScores365Url(kickoff)));
    const board = await scoreboard365.get(kickoff);
    const final = Array.isArray(board?.games) ? nflFinal365(board,game) : null;
    const detail = final?.score.every((value,i) => value === game.score[i]) ? await optionalJson(nflGame365Url(final.id)) : null;
    game.scoreCheck = nflScoreCheck(game,final,detail);
  });
  const result = nflRatesFromGames(ordered,names.nfl,year,exclusions?.get('nfl'),ledgerExcludedFixtures(ledgers,'nfl'));
  await writeChanged(cacheFile,jsonText({ schema:1, season:year, through:today, week:lastWeek, games:ordered.map(game => {
    const { id, competitionId, start, away, home, score, nflPeriod, nflPeriods, scoreCheck, international, taiwan } = game;
    return { id, competitionId, start, away, home, score, nflPeriod, nflPeriods, scoreCheck, international, taiwan };
  }) }));
  await writeChanged(join(target,'nfl.json'),jsonText(result));
  return result;
}

async function buildFootball({ target, names, fetcher, exclusions, ledgers }) {
  const file = join(target,'football.json');
  const previous = await readJson(file);
  const entries = await Promise.all(Object.entries(footballSources).map(async ([league,[division]]) => {
    const csv = await fetchPublic(football + division + '.csv',fetcher,'text');
    const rates = footballLeagueRates(csv,division,names.football,exclusions.get(league),ledgerExcludedFixtures(ledgers,league));
    const priorCount = previous?.leagues?.[league]?.games ?? 0;
    if (rates.games < priorCount && footballLeagueRates(csv,division,names.football).games < priorCount) {
      throw new Error(division + ' 的已結算場數少於上一版');
    }
    return [league,rates];
  }));
  const result = envelope({ leagues:Object.fromEntries(entries) });
  await writeChanged(file,jsonText(result));
  return result;
}

export async function buildCoverRates({ dataDir = directory, ledgerDir = join(dirname(resolve(dataDir)),'ledger'),
  now = new Date(), fetcher = fetch } = {}) {
  const target = join(dataDir,'cover-rates');
  const [names,ledgers] = await Promise.all([readJson(join(dataDir,'team-names.json')),readLedgerFiles(ledgerDir)]);
  const exclusions = await loadLedgerExclusions(ledgerDir,ledgers);
  await mkdir(target,{recursive:true});
  const options = { dataDir, target, now, names, fetcher, ledgers, exclusions };
  const results = await Promise.allSettled([buildNba(options), buildFootball(options), ...(names.nfl ? [buildNfl(options)] : [])]);
  // 直接雙擊預覽頁時，瀏覽器可讀取本機腳本。
  const [nba,soccer,nfl] = await Promise.all(['nba','football','nfl'].map(name => readJson(join(target,name + '.json'))));
  if (nba && soccer || nfl) {
    const snapshot = { ...(nba ? {nba} : {}), ...(soccer ? {football:soccer} : {}), ...(nfl ? {nfl} : {}) };
    await writeChanged(join(target,'snapshot.js'),'window.__PHASE1_COVER_RATES__=' + JSON.stringify(snapshot) + ';\n');
  }
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [nba,soccer,nfl] = await buildCoverRates();
  if (nba.status === 'fulfilled') {
    console.log(`NBA：${Object.keys(nba.value.teams).length} 隊、${nba.value.games} 場完場`);
  } else console.error('NBA 過盤率沿用上一版：' + nba.reason.message);
  if (soccer.status === 'fulfilled') {
    const counts = Object.entries(soccer.value.leagues).map(([id,row]) => id + ' ' + Object.keys(row.teams).length + ' 隊');
    const total = Object.values(soccer.value.leagues).reduce((sum,row) => sum + Object.keys(row.teams).length,0);
    console.log(`足球：${counts.join('、')}，共 ${total} 隊`);
  } else console.error('足球過盤率沿用上一版：' + soccer.reason.message);
  if (nfl?.status === 'fulfilled') console.log(`NFL：${Object.keys(nfl.value.teams).length} 隊、${nfl.value.games} 場完場`);
  else if (nfl) console.error('NFL 過盤率沿用上一版：' + nfl.reason.message);
  if ([nba,soccer,nfl].some(result => result?.status === 'rejected')) process.exitCode = 1;
}
