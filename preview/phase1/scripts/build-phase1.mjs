import {jsText} from './phase1-snapshot-output.mjs';
import {cardFixtureDirectory} from './football-card-fixtures.mjs';
import {cardDirectories} from './football-cards.mjs';
import { cornerDirectories, cornerPair, cornerLeagues } from './football-corners.mjs';
import { validCornerLine } from './football-corner-lines.mjs';
import { writeFootballCornerPreviews, writeFootballPreviewSnapshot } from './football-corner-preview.mjs';
import { readFileSync } from 'node:fs';
import { readFile, writeFile, rename, mkdir, readdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { leagues, day, easternDay, shift, espnSite, espnStats, scoreboard, reference, referenceGames,
  espnGames, espnStandings, espnInjuries, espnSummary, cbsStandings, cbsInjuries, hasPendingTeam,
  officialInjuries, officialTeamReport, officialReportUrls, pdfToText as defaultPdfToText, byInjuryName,
  fotmobPage, fotmobGames, fotmobStandings, fotmobSummary, nflScoreboardDates, nflSummary, nflTeamSchedule, nflRest,
  nflStandings365, nflStandings365Url, nflScores365Url, nflGame365Url, nflFinal365, nflScoreCheck,
  keepsNflScoreVerification, pregameLocked } from './sports.mjs';
import { lotteries, officialTaiwan, officialCalifornia, sourcesLottery, taiwanResults, hkjcResults,
  californiaResults, reconcile } from './lottery.mjs';
import { datePreviews, enrichEurope, europeSeasonSchedule } from './europe-preview.mjs';
import { archiveFootballLine, footballCollector, footballSeason } from './football-pregame.mjs';
import { rememberStandingGame } from './football-standings-history.mjs';
import { footballCompetitions, footballScoreboard, recentFootballStart, repairFootballResults,
  standingKey } from './football-scoreboard-history.mjs';
import { collectFootballXg, fotmobBrowser, gameXg } from './football-xg.mjs';
import { archiveNbaLine, archiveOdds, archivedOdds, collectOdds, espnMarket, findOddsHistory,
  capturedFootballMarket, latestTaiwanMarket, freezeOdds, nbaRates, collectNflInternational, nflInternationalHistory, nflTaiwanOdds } from './odds.mjs';
import { verifyNflHistory } from './nfl-odds.mjs';
import { nflMarketForm, nflMarketWeek, nflMarketWeekUrl, nflTouchdownCandidates, nflTouchdownForm,
  nflTouchdownSummary, updateNflTouchdowns, verifyNflTouchdownCache } from './nfl-market-form.mjs';
import { collectHockey, verifyHockey } from './hockey-collector.mjs';
import {sweepHockeyHistory} from './hockey-history.mjs';
import {leagueScoreboard, resultLeagues, saveNflResults, verifyNflResults} from './league-scoreboard-history.mjs';
import {recentResultStart} from './match-integrity.mjs';
import { ledgerExcludedFixtures, loadLedgerExclusions, readLedgerFiles } from './cover-ledger.mjs';
import { nbaScheduleMonths, nbaScheduleIndex, nbaRest, nbaLineupUrl, officialNbaStarters, espnNbaStarters,
  nbaLineup, nbaChanges } from './nba-pregame.mjs';
import { tipoffCandidates, repairNbaTipoff, verifyTipoff } from './nba-tipoff.mjs';
import { captureNbaMargins } from './nba-margins.mjs';
import { captureNbaCardNotes } from './nba-meetings.mjs';
import { loadOddsSnapshots } from '../../../football/scripts/official-odds.mjs';
import { observedMarkets, capturedNbaMarket, storeLineObservations, verifyStoredLineObservations } from './nba-line-snapshots.mjs';
import {pregameDirectory, verifyPregameData, writePregameData} from './pregame-data.mjs';

const directory = fileURLToPath(new URL('../data/',import.meta.url));
const hkjc = 'https://info.cld.hkjc.com/graphql/base/';
const hkQuery = {
  method:'POST', headers:{'Content-Type':'application/json', Origin:'https://bet.hkjc.com'},
  body:JSON.stringify({ operationName:'marksixResult', variables:{ lastNDraw:5, drawType:'All' }, query:
    readFileSync(new URL('./marksix.graphql',import.meta.url),'utf8').trim() }),
};
const json = JSON.parse;
const identity = value => value;
const gamesKey = game => [game.away.key, game.home.key].join('|');
const dateKey = game => [day(game.start),gamesKey(game)].join('|');
const fixtureKey = game => hasPendingTeam(game) ? 'event|' + game.id : dateKey(game);
const byStart = (a,b) => a.start.localeCompare(b.start) || Number(hasPendingTeam(a)) - Number(hasPendingTeam(b)) ||
  (hasPendingTeam(a) ? a.id.localeCompare(b.id) : 0);
const timestampFields = new Set(['updatedAt','generatedAt','firstSeenAt','firstAt']);
const timeReplacer = (key,value) => timestampFields.has(key) ? undefined : value;
const withoutTimes = value => JSON.parse(JSON.stringify(value,timeReplacer));
const same = (a,b) => JSON.stringify(a,timeReplacer) === JSON.stringify(b,timeReplacer);
const reportContent = report => json(JSON.stringify(report,(key,value) =>
  key === 'publishedAt' ? undefined : timeReplacer(key,value)));
const transportFields = new Set(['provenance','espnId','fotmobPath','abbreviation','sourceName']);
const snapshotSignature = snapshot => JSON.stringify(snapshot,function (key,value) {
  if (timestampFields.has(key) || transportFields.has(key)) return undefined;
  if (key === 'injuries' && value?.provenance?.source) return {...value, source:value.provenance.source};
  if (key === 'id' && (this.start || this.key) && !hasPendingTeam(this)) return undefined;
  if (key === 'start') return Date.parse(value);
  if (key === 'groups') {
    return [...new Set(value.map(row => JSON.stringify([row.numbers,row.special])))].sort();
  }
  return value;
});
const jsonText = value => JSON.stringify(value,null,2) + '\n';

async function read(file) {
  try { return json(await readFile(file,'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function atomic(file, content) {
  await mkdir(dirname(file), {recursive:true});
  const temporary = file + '.' + process.pid + '.tmp';
  await writeFile(temporary,content);
  await rename(temporary,file);
}

async function writeChanged(file, value, prior) {
  if (same(value,prior)) return false;
  await atomic(file,jsonText(value));
  return true;
}

export function phase1Requester(fetcher, now, requests, interval, pdfToText = defaultPdfToText) {
  const schedules = new Map();
  const cache = new Map();
  const started = performance.now();
  const stamp = () => new Date(Date.parse(now) + performance.now() - started).toISOString();
  async function attempt(url, options) {
    const host = new URL(url).hostname;
    const start = Math.max(Date.now(), schedules.get(host) ?? 0);
    schedules.set(host, start + (host === 'www.esportslottery.com.tw' ? Math.max(400,interval) : interval));
    await delay(Math.max(0,start-Date.now()));
    const response = await fetcher(url, { ...options, headers:{
      'User-Agent':'Mozilla/5.0 (compatible; Yuncai101Phase1/1.0)', Accept:'application/json,text/html;q=0.9,*/*;q=0.1',
      ...options?.headers }, signal:AbortSignal.timeout(15000) });
    // PDF 等二進位檔用 latin1 字串無損傳遞，由呼叫端再轉回 Buffer。
    const text = !response.ok ? null : options?.binary ? Buffer.from(await response.arrayBuffer()).toString('latin1') : await response.text();
    return { status:response.status, text };
  }
  async function fetchText(url, options, maxAttempts) {
    const attempts = [];
    for (let n = 0; n < maxAttempts; n++) {
      try {
        const result = await attempt(url,options);
        attempts.push({ httpStatus:result.status });
        if (result.text !== null) return { ...result, attempts, updatedAt:stamp() };
      } catch (error) {
        attempts.push({ error:error.name === 'TimeoutError' ? '逾時' : String(error.cause?.code || error.cause?.message || error.message).slice(0,180) });
      }
      if (n + 1 < maxAttempts) await delay(interval);
    }
    return { status:attempts.at(-1).httpStatus ?? null, text:null, attempts, updatedAt:stamp() };
  }
  // NBA 官方傷兵報告：依時間推算最新一份的網址，抓不到（403／404 代表那一份還沒產生）就往前一份找；
  // 只留一筆來源紀錄，避免每次往前找的失敗把來源報告弄亂。任何失敗都回傳 data:null，由呼叫端退回 ESPN。
  async function firstAvailable(item, source, urls, parse) {
    const attempts = [];
    let hit = null, error = null;
    for (const url of urls) {
      try {
        const result = await attempt(url,{ binary:true });
        attempts.push({ httpStatus:result.status });
        if (result.text !== null) { hit = { url, text:result.text }; break; }
        if (![403,404].includes(result.status)) { error = 'HTTP ' + result.status; break; }
      } catch (failure) {
        attempts.push({ error:failure.name === 'TimeoutError' ? '逾時' : String(failure.cause?.code || failure.cause?.message || failure.message).slice(0,180) });
        error = attempts.at(-1).error;
        break;
      }
    }
    const url = hit?.url ?? urls[0];
    const provenance = { source, url, updatedAt:stamp() };
    let data = null;
    if (hit) {
      try {
        data = parse(pdfToText(Buffer.from(hit.text,'latin1')));
        if (data.publishedAt) provenance.publishedAt = data.publishedAt;
      }
      catch (failure) { error = String(failure.message).slice(0,180); }
    } else error ??= '找不到最近 ' + urls.length + ' 份報告（HTTP ' + (attempts.at(-1)?.httpStatus ?? '無回應') + '）';
    // 來源報告用固定的官方頁面網址（實際 PDF 檔名每 15 分鐘就換，寫進去會讓報告每次都變）；PDF 網址留在資料的 provenance。
    requests.push({ item, ...provenance, url:'https://official.nba.com/nba-injury-report-2026-27-season/', status:error ? 'failed' : 'ok',
      httpStatus:attempts.at(-1)?.httpStatus ?? null, error, count:data ? data.groups.length : 0, attempts });
    return { data, provenance };
  }
  const request = async function request(item, source, url, decode, parse, options, maxAttempts = 2) {
    const key = url + (options?.body ?? '');
    if (!cache.has(key)) cache.set(key, fetchText(url,options,maxAttempts));
    const result = await cache.get(key);
    const provenance = { source, url, updatedAt:result.updatedAt };
    let data = null, error = null;
    if (result.text === null) error = result.status ? 'HTTP ' + result.status : result.attempts.at(-1).error;
    else {
      try {
        const payload = decode(result.text);
        data = parse(payload);
        const publication = payload?.datePublished ?? payload?.publishedAt;
        if (typeof publication === 'string' && /T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(publication) &&
            Number.isFinite(Date.parse(publication))) provenance.publishedAt = new Date(publication).toISOString();
      }
      catch (failure) { error = String(failure.message).slice(0,180); }
    }
    const count = data === null ? 0 : Array.isArray(data) ? data.length : Object.keys(data).length;
    requests.push({ item, ...provenance, status:error ? 'failed' : data === null ? 'unavailable' : 'ok',
      httpStatus:result.status, error, count, attempts:result.attempts });
    return { data, provenance };
  };
  request.firstAvailable = firstAvailable;
  request.recordSelection = (item, selection) => {
    const record = requests.find(row => row.item === item);
    if (record) record.selectedFor = selection;
  };
  return request;
}

function combine(results) {
  const unique = new Map();
  // The same game may occur in two adjacent scoreboard responses.
  // Prefer ESPN whenever both providers list the fixture.
  for (const { data, provenance } of results.toReversed()) {
    for (const game of data ?? []) {
      const exact = [...unique.values()].find(existing => existing.id === game.id ||
        (!hasPendingTeam(existing) && !hasPendingTeam(game) && gamesKey(existing) === gamesKey(game) &&
          Math.abs(Date.parse(existing.start)-Date.parse(game.start)) < 3*3600000));
      if (exact && !hasPendingTeam(exact) && hasPendingTeam(game)) continue;
      if (exact && exact.provenance.source === 'ESPN' && provenance.source !== 'ESPN') continue;
      if (exact) unique.delete(exact.id);
      unique.set(game.id, { ...game, provenance });
    }
  }
  return [...unique.values()].sort(byStart);
}

function scoreboardMarkets(payload,league) {
  const games = espnGames(payload,league);
  const markets = new Map(payload.events.map(event => [String(event.id),event.competitions?.[0]?.odds]));
  return games.map(game => hasPendingTeam(game) ? game : {...game,espnOdds:espnMarket(markets.get(game.id))});
}

async function refreshDomesticPreviews(prior,request,oddsData,now) {
  const configs = new Map(leagues.filter(league => league.sport === 'football' && !league.europe)
    .map(league => [league.id,league]));
  return new Map(await Promise.all([...prior].map(async ([date,snapshot]) => {
    const tomorrow = shift(date,1);
    const rows = await Promise.all((snapshot?.leagues ?? []).filter(row => configs.has(row.id)).map(async saved => {
      const config = configs.get(saved.id);
      // Both Taipei dates include games from three adjacent ESPN scoreboard dates.
      const results = await Promise.all([shift(date,-1),date,tomorrow].map(value =>
        request(config.id+'.preview-schedule.'+value,'ESPN',scoreboard(config,value),json,payload => {
          const games = scoreboardMarkets(payload,config);
          if (games.some(game => game.away.unmapped || game.home.unmapped)) throw new Error('預覽隊名未正確對照');
          return games;
        })));
      if (results.some(row => row.data === null)) return null;
      const games = combine(results).filter(game => [date,tomorrow].includes(day(game.start)));
      const eligible = games.filter(game => game.status === 'scheduled' && Date.parse(game.start) > now);
      const markets = await collectOdds(config.id,eligible,date,now,request,oddsData.missing,oddsData.lists);
      const upcoming = new Set(eligible.map(game => game.id));
      const next = !games.some(game => day(game.start) === date) && eligible[0];
      return {...saved,...(Object.hasOwn(saved,'next') ? {next:next ? {
        start:next.start,away:next.away,home:next.home,provenance:next.provenance,
      } : null} : {}),games:games.map(({espnOdds,...game}) => {
        const previous = saved.games.find(row => row.id === game.id && Date.parse(row.start) === Date.parse(game.start) &&
          gamesKey(row) === gamesKey(game));
        if (!upcoming.has(game.id)) return {...previous,...game};
        const {odds:stale,...previousFixture} = previous ?? {};
        const market = markets.get(game.id);
        const taiwan = latestTaiwanMarket(capturedFootballMarket(game,oddsData.footballOfficial,now),market?.taiwan);
        const odds = freezeOdds(null,{...market,taiwan},false);
        return {...previousFixture,...game,...(odds ? {odds} : {})};
      })};
    }));
    return [date,rows.filter(Boolean)];
  })));
}

export function freezePregame(game, previous, incoming, pastKickoff = false) {
  if (pregameLocked(game,previous,pastKickoff)) return {
    ...(previous || { lineup:null, sides:null }), locked:true
  };
  let lineup = incoming.lineup || previous?.lineup || null;
  if (lineup) lineup = { ...lineup, firstAt:previous?.lineup?.firstAt || lineup.firstAt };
  const football = Object.hasOwn(incoming,'football') ? { football:incoming.football ?? previous?.football ?? null } : {};
  const nba = Object.fromEntries(['nbaMargins','nbaMeetings','nbaOut']
    .filter(key => previous?.[key]).map(key => [key,previous[key]]));
  return { locked:false, lineup, sides:incoming.sides ?? previous?.sides ?? null, ...football, ...nba };
}

function recoverPregame(game, saved) {
  const start = Date.parse(game.start);
  return saved.find(row => row.id === game.id ||
    (row.teams === gamesKey(game) && (day(row.start) === day(game.start) || Math.abs(Date.parse(row.start) - start) < 12*3600000)))?.pregame;
}

async function collectNfl(league, date, now, request, saved, previous, dailyGames, oddsData, dataDir) {
  const tomorrow = shift(date,1);
  const sources = (item,url,parse) => request('nfl.' + item,'ESPN',url,json,parse);
  const second = (item,url,parse) => request('nfl.' + item,'365scores',url,json,parse);
  const [schedule, standings] = await Promise.all([
    Promise.all(nflScoreboardDates(date,tomorrow).map(value =>
      sources('schedule.' + value,scoreboard(league,value),payload => espnGames(payload,league)))),
    sources('standings',espnStats + '/football/nfl/standings',payload => espnStandings(payload,league)).then(result =>
      result.data?.length === 32 ? result : second('standings',nflStandings365Url,nflStandings365).then(backup => backup.data ? backup : result)),
  ]);
  const knownSchedule = schedule.every(row => row.data !== null);
  const target = combine(schedule).filter(game => [date,tomorrow].includes(day(game.start)));
  if (!knownSchedule) {
    for (const game of [...(dailyGames ?? []), ...(previous?.games ?? [])]) {
      if ([date,tomorrow].includes(day(game.start)) && !target.some(row => dateKey(row) === dateKey(game))) target.push(game);
    }
    target.sort((a,b) => a.start.localeCompare(b.start));
  }
  const table = standings.data === null ? previous?.standings ?? null : { value:standings.data, provenance:standings.provenance };
  const asOf = Date.parse(now);
  const canUpdate = game => game.status === 'scheduled' && Date.parse(game.start) > asOf && !recoverPregame(game,saved)?.locked;
  const marketWeeks = new Map();
  const marketHistory = game => {
    const {season,week} = game;
    if (!Number.isInteger(season) || !Number.isInteger(week) || week < 1 || week > 18) return [];
    return Promise.all(Array.from({length:Math.min(8,week)},(_,i) => {
      const number = week - i;
      const key = season + '/' + number;
      if (!marketWeeks.has(key)) marketWeeks.set(key,sources('market-week.' + key,nflMarketWeekUrl(season,number),
        payload => nflMarketWeek(payload,league,season,number)).then(row => row.data ?? []));
      return marketWeeks.get(key);
    })).then(rows => rows.flat());
  };
  const upcoming = target.filter(canUpdate);
  const histories = new Map(upcoming.map(game => [game.id,marketHistory(game)]));
  const touchdownHistory = Promise.all(upcoming.map(async game =>
    nflTouchdownCandidates(await histories.get(game.id),game))).then(async rows => {
    const candidates = rows.flat();
    if (!candidates.length) return null;
    const file = join(dataDir,'nfl-touchdowns.json');
    const prior = await read(file).then(cache => {
      if (cache !== null) verifyNflTouchdownCache(cache);
      return cache;
    }).catch(error => {
      console.warn('NFL 達陣快取讀取失敗：' + error.message);
      return null;
    });
    const cache = await updateNflTouchdowns(prior,candidates,async game => (await request(
      'nfl.touchdowns.' + game.espnId,'ESPN',espnSite + '/football/nfl/summary?event=' + game.espnId,
      json,payload => nflTouchdownSummary(payload,game),undefined,1)).data);
    if (Object.keys(cache).length) await writeChanged(file,cache,prior).catch(error => {
      console.warn('NFL 達陣快取保存失敗：' + error.message);
    });
    return cache;
  });
  const international = await collectNflInternational(upcoming,request,oddsData.missing);
  let backupInjuries;
  const fetchBackup = () => backupInjuries ??= request('nfl.injuries','CBS Sports','https://www.cbssports.com/nfl/injuries/',
    identity,html => cbsInjuries(html,'nfl'));
  const games = await Promise.all(target.map(async game => {
    const old = recoverPregame(game,saved);
    const teams = [game.away,game.home];
    const archive = oddsData.history.get('nfl-pinnacle-' + footballSeason(game.start)).games;
    const local = nflTaiwanOdds(oddsData.nflTaiwan.get(footballSeason(game.start)),game);
    const priorInternational = archivedOdds(archive,game)?.international ?? game.odds?.international;
    const internationalMarket = canUpdate(game) && international !== null ? international.get(game.id) : priorInternational;
    const odds = { ...(local ? { taiwan:local } : game.odds?.taiwan ? { taiwan:game.odds.taiwan } : {}),
      ...(internationalMarket ? { international:internationalMarket } : {}) };
    const summary = canUpdate(game) || game.status === 'final' ?
      (await sources('summary.' + game.id,espnSite + '/football/nfl/summary?event=' + game.espnId,
        payload => nflSummary(payload,game))).data : null;
    const currentRecords = teams.map((team,i) => {
      const row = table?.value.find(item => item.team.key === team.key);
      const overall = row?.overall ?? (row ? [row.wins,row.losses,...(row.ties ? [row.ties] : [])].join('-') : game.records?.[i]);
      if (!row) return overall ? { overall } : null;
      const played = row.wins + row.losses + row.ties;
      return { overall, home:row.home, away:row.away, division:row.division, conference:row.conference, streak:row.streak,
        pointsFor:played && row.pointsFor != null ? (row.pointsFor / played).toFixed(1) : null,
        pointsAgainst:played && row.pointsAgainst != null ? (row.pointsAgainst / played).toFixed(1) : null };
    });
    const history = await histories.get(game.id) ?? [];
    const sides = canUpdate(game) ? await Promise.all(teams.map(async (team,i) => {
      const prior = old?.sides?.[i];
      const [schedule, backup] = await Promise.all([
        sources('team-schedule.' + team.key,`${espnSite}/football/nfl/teams/${team.id}/schedule?season=${footballSeason(game.start)}&seasontype=2`,
          payload => nflTeamSchedule(payload,team)),
        summary?.injuries[i] == null ? fetchBackup() : null,
      ]);
      const injuries = summary?.injuries[i] ?? backup?.data?.[team.key];
      const recent = summary?.recent[i]?.map(row => ({ ...row, overtime:schedule.data?.find(event => event.id === row.id)?.overtime ?? row.overtime }));
      const marketRows = nflMarketForm(history,team.key,game.start);
      const touchdowns = nflTouchdownForm(history,team.key,game.start,await touchdownHistory);
      return { record:currentRecords[i] ?? prior?.record ?? null,
        injuries:injuries ? {value:injuries} : prior?.injuries ?? null,
        recent:recent ?? prior?.recent ?? null, rest:nflRest(game.start,schedule.data) ?? prior?.rest ?? null,
        markets:marketRows.length >= (prior?.markets?.length ?? 0) ? marketRows : prior.markets,
        touchdowns:touchdowns.length >= (prior?.touchdowns?.length ?? 0) ? touchdowns : prior.touchdowns };
    })) : null;
    const pregame = freezePregame(game,old,{lineup:null,sides},!canUpdate(game));
    const priorGame = [dailyGames,previous?.games].flatMap(rows => rows ?? []).find(row => row.id === game.id &&
      row.status === game.status && same(row.score,game.score));
    let scoreCheck;
    if (game.status === 'final') {
      // 今日比分先寫入，若上次更新只寫完一部分，先採用今日檔的那筆狀態。
      const verificationPrior = previous?.games.find(row => row.id === game.id) ?? dailyGames?.find(row => row.id === game.id);
      if (verificationPrior?.status === 'final' && keepsNflScoreVerification(game,verificationPrior)) {
        scoreCheck = verificationPrior.scoreCheck;
      } else {
        const final = (await second('score-check.' + game.id,nflScores365Url(day(game.start)),payload => nflFinal365(payload,game))).data;
        const detail = final && same(game.score,final.score) ?
          (await second('score-periods.' + game.id,nflGame365Url(final.id),identity)).data : null;
        scoreCheck = nflScoreCheck(game,final,detail);
      }
    }
    if (internationalMarket && (canUpdate(game) || game.status === 'final')) {
      // 保留每種盤口最後一次賽前記錄，即使另一種玩法較早撤下。
      const merged = { ...priorInternational, ...internationalMarket };
      if (internationalMarket.markets) {
        merged.markets = { ...priorInternational?.markets };
        for (const [key, market] of Object.entries(internationalMarket.markets)) merged.markets[key] = { ...merged.markets[key], ...market };
      }
      archiveOdds(archive,{ ...game, odds:{international:merged} },'nfl');
    }
    return { ...game, odds, pregame, currentRecords, scoreCheck,
      weather:game.weather ?? summary?.weather ?? priorGame?.weather ?? null,
      nflStats:summary?.stats ?? priorGame?.nflStats ?? null, nflScoring:summary?.scoring ?? priorGame?.nflScoring ?? null };
  }));
  const nextGame = games.find(game => game.status === 'scheduled');
  const next = !games.some(game => day(game.start) === date) && nextGame ?
    { start:nextGame.start, away:nextGame.away, home:nextGame.home, provenance:nextGame.provenance } : null;
  const available = schedule.find(result => result.data !== null)?.provenance;
  return { id:league.id, name:league.name, sport:league.sport, games, next, standings:table,
    schedule:{ status:knownSchedule ? 'ok' : available ? 'partial' : 'missing', sources:available ? [available] : [] } };
}

async function collectLeague(league, date, now, request, saved, previous, footballLines, yesterdayGames, footballXg,
  missingPlayerNames, oddsData, dailyGames, nbaHistory, nbaLineupSources, footballHistory) {
  const tomorrow = shift(date,1), yesterday = shift(date,-1);
  const tipoffEvents = [];
  const scoreboardObservations = new Map();
  const nba = league.id === 'nba';
  const dates = Array.from({length:nba ? 4 : 3}, (_,i) => shift(date,i-(nba ? 2 : 1)));
  const fot = (item, parse) => request(league.id + '.' + item, 'FotMob', league.backup, fotmobPage, parse, fotmobBrowser);
  const espn = (item,url,parse) => request(league.id + '.' + item,'ESPN',url,json,parse);
  const cbs = (item,parse) => request(league.id + '.' + item,'CBS Sports','https://www.cbssports.com/nba/' + item + '/',identity,parse);
  const schedules = Promise.all(dates.map(async value => {
    const primary = await espn('schedule.' + value,scoreboard(league,value),payload => {
      const games = scoreboardMarkets(payload,league);
      if (nba) tipoffEvents.push(...tipoffCandidates(payload));
      return games;
    });
    if (primary.data !== null) {
      if (nba) for (const game of primary.data) {
        if (game.espnOdds) scoreboardObservations.set(game.id,primary.provenance.updatedAt);
      }
      return primary;
    }
    return nba
      ? request('nba.schedule.' + value,'Basketball Reference',reference(value),identity,html => referenceGames(html,value))
      : fot('schedule.' + value, page => fotmobGames(page,league));
  }));
  const standingsPromise = (async () => {
    const primary = await espn('standings',`${espnStats}/${league.api}/standings`,payload => espnStandings(payload,league));
    if (primary.data !== null) return primary;
    return nba ? cbs('standings',cbsStandings) : fot('standings',page => fotmobStandings(page,league));
  })();
  const schedule = await schedules;
  const events = combine(schedule);
  const target = events.filter(game => [date,tomorrow].includes(day(game.start)));
  if (schedule.some(result => result.data === null)) {
    for (const game of previous?.games ?? []) {
      if ([date,tomorrow].includes(day(game.start)) &&
          !target.some(event => event.id === game.id || fixtureKey(event) === fixtureKey(game))) target.push(game);
    }
    target.sort(byStart);
  }
  const asOf = Date.parse(now);
  const nbaCapture = game => game.status === 'scheduled' && game.timeValid !== false && !hasPendingTeam(game) &&
    Date.parse(game.start) > asOf && !recoverPregame(game,saved)?.locked;
  const restPromise = nba && target.some(game => !hasPendingTeam(game)) ? (async () => {
    const seasonStart = footballSeason(now) + '-10-01';
    const months = nbaScheduleMonths(seasonStart,easternDay(target.at(-1).start));
    const monthly = await Promise.all(months.map(month => espn('season-schedule.' + month,
      `${espnSite}/${league.api}/scoreboard?dates=${month.replace('-','')}&limit=500`,payload => {
        if (payload?.events?.length >= 500) throw new Error('NBA 月賽程超過回傳上限');
        const games = espnGames(payload,league);
        tipoffEvents.push(...tipoffCandidates(payload));
        return games;
      })));
    const gap = monthly.findLastIndex(row => row.data === null);
    // 當月失敗時使用已封存的賽果及每日成功取得的賽程，避免跨過缺日推算連續場次。
    let from = gap < 0 ? seasonStart : months[gap + 1] ? months[gap + 1] + '-01' : dates[0];
    if (gap === months.length - 1 && gap >= 0) {
      const lastGap = schedule.findLastIndex(row => row.data === null);
      from = dates[lastGap + 1] ?? date;
    }
    return { index:nbaScheduleIndex([...monthly.map(row => row.data ?? []),await nbaHistory,events,target]), from, seasonStart };
  })() : null;
  // NBA 傷兵以官方報告為主；官方抓不到或該場還沒提交時退回 ESPN（再不行才用 CBS）。
  const injuriesPromise = nba && target.some(nbaCapture) ? (async () => {
    const [official, primary] = await Promise.all([
      request.firstAvailable('nba.injuries.official','NBA 官方傷兵報告',officialReportUrls(now),officialInjuries),
      espn('injuries',espnSite + '/basketball/nba/injuries',espnInjuries)
    ]);
    return { official, fallback:primary.data !== null ? primary : await cbs('injuries',cbsInjuries) };
  })() : null;
  const [standings, injuries] = await Promise.all([standingsPromise,injuriesPromise]);
  const table = standings.data === null ? previous?.standings ?? null : { value:standings.data, provenance:standings.provenance };
  let fotEvents;
  async function fotMatches() {
    fotEvents ??= fot('fixture-index',page => fotmobGames(page,league));
    return fotEvents;
  }
  let next = null;
  if (!target.some(game => day(game.start) === date)) {
    const nextEvent = target.find(game => game.status === 'scheduled')
      ?? (nba ? null : (await fotMatches()).data?.find(game => day(game.start) >= tomorrow && game.status === 'scheduled'));
    if (!nextEvent && schedule.some(row => row.data === null) && previous?.next &&
        day(previous.next.start) >= date) next = previous.next;
    if (nextEvent) next = { start:nextEvent.start, away:nextEvent.away, home:nextEvent.home,
      ...(nextEvent.timeValid === false ? {timeValid:false} : {}), provenance:nextEvent.provenance || (await fotMatches()).provenance };
  }
  const excluded = oddsData.exclusions.get(league.id), fixtures = ledgerExcludedFixtures(oddsData.ledgers,league.id);
  const collectFootball = nba ? null : footballCollector(league,request,missingPlayerNames,excluded,fixtures,
    season => footballHistory.get(season).matches);
  const footballCapture = game => !nba && !hasPendingTeam(game) && game.status === 'scheduled' &&
    game.timeValid !== false && Date.parse(game.start) > asOf &&
    !recoverPregame(game,saved)?.locked;
  const historyReady = collectFootball?.prefetchHistory(target.filter(footballCapture),asOf);
  const xgBySeason = collectFootball && collectFootballXg({ league:league.id, asOf, request, csv:collectFootball.csv,
    batches:Map.groupBy(target.filter(footballCapture),game => footballSeason(game.start)),
    cacheFor:year => footballXg.get(year).matches });
  const archiveFor = game => oddsData.history.get(league.id + '-' + footballSeason(game.start)).games;
  const priorOdds = game => {
    const matches = row => row.id === game.id || dateKey(row) === dateKey(game) &&
      Math.abs(Date.parse(row.start) - Date.parse(game.start)) <= 3*3600000;
    return { ...archivedOdds(archiveFor(game),game), ...yesterdayGames?.find(matches)?.odds,
      ...previous?.games.find(matches)?.odds, ...game.odds };
  };
  const canUpdateOdds = game => game.status === 'scheduled' && game.timeValid !== false &&
    Date.parse(game.start) > asOf && !recoverPregame(game,saved)?.locked;
  const eligible = target.filter(game => !hasPendingTeam(game) && (canUpdateOdds(game) || game.status === 'final' &&
    !recoverPregame(game,saved)?.locked && !priorOdds(game)?.taiwan &&
    asOf - Date.parse(game.endedAt ?? game.start) <= (game.endedAt ? 3 : 6)*3600000));
  const observe = nba ? (game,market,kind,channel,time,status) => {
    const observedAt = channel === 'espn-draftkings' ? scoreboardObservations.get(game.id) : time;
    oddsData.nbaObservations.push(...observedMarkets(game,market,kind,channel,observedAt,status));
  } : undefined;
  const nbaArchiveFor = game => oddsData.nbaOfficial.get(footballSeason(game.start));
  const oddsById = await collectOdds(league.id,eligible,date,asOf,request,oddsData.missing,oddsData.lists,observe);
  const oddsFor = game => {
    const prior = priorOdds(game);
    const collected = oddsById.get(game.id);
    const nbaArchive = nba && nbaArchiveFor(game);
    const scoreboard = nba && capturedNbaMarket(nbaArchive,game,asOf,'taiwan-scoreboard');
    const {code,open} = prior.taiwan ?? {};
    const captured = nba ? capturedNbaMarket(nbaArchive,game,asOf) :
      capturedFootballMarket(game,oddsData.footballOfficial,asOf);
    const savedScoreboard = scoreboard && {...(code ? {code} : {}),...scoreboard,...(open ? {open} : {})};
    const liveTaiwan = collected?.taiwan;
    const pregameTaiwan = captured && Date.parse(liveTaiwan?.capturedAt) >= Date.parse(game.start) ? undefined : liveTaiwan;
    const latest = latestTaiwanMarket(captured,pregameTaiwan,savedScoreboard,prior.taiwan);
    const selected = !nba && captured?.markets && latest?.code === captured.code ?
      {...latest,markets:captured.markets} : latest;
    const {capturedAt:previousAt,...previousQuote} = prior.taiwan ?? {};
    const {capturedAt:observedAt,...quote} = selected ?? {};
    const unchangedScoreboard = latest === liveTaiwan && previousAt && observedAt && same(previousQuote,quote);
    const taiwan = unchangedScoreboard ? prior.taiwan : selected;
    const incoming = {...collected,taiwan};
    // 第一次看到剛完賽的場次，才可用封存的運彩盤初始化。
    if (game.status === 'final' && incoming?.taiwan && !prior.taiwan) prior.taiwan = incoming.taiwan;
    return freezeOdds(prior,incoming,!canUpdateOdds(game));
  };
  for (const game of [...new Map([...events,...target].map(game => [game.id,game])).values()]) {
    if (hasPendingTeam(game) || game.status !== 'final' || day(game.start) < yesterday || day(game.start) > tomorrow) continue;
    const odds = oddsFor(game);
    if (odds?.taiwan) {
      const season = footballSeason(game.start);
      if (nba) archiveNbaLine(oddsData.nba.get(season).games,{ ...game, odds });
      else archiveFootballLine(footballLines.get(season).games,{ ...game, odds },league.id);
    }
    archiveOdds(archiveFor(game),{ ...game, odds },league.id);
  }
  async function details(game, kind) {
    let primary;
    const options = { includeFormations:kind === 'lineup' };
    const coverage = result => kind === 'lineup' ? Number(!!result?.data)
      : result?.data?.flatMap(side => Object.values(side)).filter(value => value !== null).length ?? 0;
    if (game.espnId) {
      const url = `${espnSite}/${league.api}/summary?event=${game.espnId}`;
      primary = await espn(kind + '.' + game.id,url,payload => espnSummary(payload,game,kind,options));
      if (primary.data !== null && (kind === 'lineup' || coverage(primary) === 6)) {
        return { value:primary.data, provenance:primary.provenance };
      }
    }
    const pair = game.fotmobPath ? game : (await fotMatches()).data?.find(match => gamesKey(match) === gamesKey(game)
      && Math.abs(Date.parse(match.start) - Date.parse(game.start)) <= 15*60000);
    let backup;
    if (pair?.fotmobPath) {
      const url = 'https://www.fotmob.com' + pair.fotmobPath.split('#')[0];
      backup = await request(league.id + '.' + kind + '.' + game.id,'FotMob',url,fotmobPage,
        page => fotmobSummary(page,{...game,fotmobPath:pair.fotmobPath},kind,options));
    }
    const selected = coverage(backup) > coverage(primary) ? backup : primary;
    return selected?.data ? { value:selected.data, provenance:selected.provenance } : null;
  }
  const knownSchedule = schedule.every(result => result.data !== null);
  async function collectNbaLineup(game, previousLineup) {
    const beforeTip = result => result && Date.parse(result.provenance.updatedAt) < Date.parse(game.start) ? result : null;
    const official = nbaLineupSources.has('official') ? beforeTip(await request('nba.lineup.' + game.id,'NBA 官方',nbaLineupUrl(easternDay(game.start)),json,
      payload => {
        const result = officialNbaStarters(payload,game);
        return result?.some(Boolean) ? result : null;
      },undefined,1)) : null;
    const fallback = nbaLineupSources.has('espn') && game.espnId && Date.parse(game.start) - asOf <= 90*60000 && !official?.data?.every(Boolean)
      ? beforeTip(await espn('lineup.' + game.id,`${espnSite}/${league.api}/summary?event=${game.espnId}`,payload => {
        const result = espnNbaStarters(payload,game);
        return result?.some(Boolean) ? result : null;
      })) : null;
    return nbaLineup(previousLineup,official,fallback);
  }
  const games = await Promise.all(target.map(async game => {
    if (hasPendingTeam(game)) {
      const {odds, espnOdds, currentRecords, backToBack, rest, lineRates, ...fixture} = game;
      return { ...fixture, pregame:freezePregame(game,null,{}), stats:null };
    }
    const currentDay = day(game.start);
    const previousGame = previous?.games.find(row => dateKey(row) === dateKey(game));
    const old = recoverPregame(game,saved);
    const capture = nba && nbaCapture(game);
    const untilStart = Date.parse(game.start) - asOf;
    const collectAnalysis = footballCapture(game);
    const lineupNeeded = collectAnalysis && untilStart <= 90*60000 ||
      league.teams && !old?.lineup && ['live','final'].includes(game.status);
    const statsNeeded = !nba && currentDay === date && game.status === 'final';
    const periodsNeeded = !nba && ['live','final'].includes(game.status) && game.espnId;
    const [lineup,stats,analysis,xg,periods,restContext,knockout] = await Promise.all([
      capture ? collectNbaLineup(game,old?.lineup) : lineupNeeded ? details(game,'lineup') : null,
      statsNeeded ? details(game,'stats') : null,
      (collectAnalysis || league.teams && !old?.football) ? collectFootball(game,date,archiveFor(game),
        {historyReady:collectAnalysis ? historyReady : null,previous:old?.football,includeMarketHistory:collectAnalysis}) : null,
      collectAnalysis ? xgBySeason.then(teams => teams.get(footballSeason(game.start))) : null,
      periodsNeeded ? espn('periodScores.' + game.id,`${espnSite}/${league.api}/summary?event=${game.espnId}`,
        payload => espnSummary(payload,game,'periodScores')) : null,
      restPromise,
      periodsNeeded && game.leg ? espn('knockoutScore.' + game.id,`${espnSite}/${league.api}/summary?event=${game.espnId}`,
        payload => espnSummary(payload,game,'knockoutScore')) : null,
    ]);
    const priorPeriods = !nba && [dailyGames, previous?.games, yesterdayGames].map(rows => rows?.find(row =>
      row.periodScores && (game.espnId ? row.espnId === game.espnId : dateKey(row) === dateKey(game)))?.periodScores).find(Boolean);
    const periodScores = periods?.data ?? priorPeriods;
    const extended = periods?.data?.extraTime || periods?.data?.shootout;
    const regulation = periodScores?.firstHalf?.every(Number.isInteger) && periodScores?.secondHalf?.every(Number.isInteger) &&
      periodScores.firstHalf.map((value,i) => value + periodScores.secondHalf[i]);
    const teams = [game.away,game.home];
    const records = nba ? teams.map(team => {
      const record = table?.value.find(row => row.team.key === team.key);
      return record ? { value:[record.wins,record.losses], provenance:table.provenance } : null;
    }) : null;
    const prior = old?.sides;
    const sides = capture ? teams.map((team,index) => {
      const official = injuries.official.data ? officialTeamReport(injuries.official.data,team,game) : null;
      const fallback = injuries.fallback.data?.[team.key] ?? injuries.fallback.data?.[team.sourceName];
      const previousInjuries = prior?.[index]?.injuries;
      const previousRelease = previousInjuries?.provenance?.publishedAt;
      const olderOfficial = official && previousInjuries?.provenance?.source === injuries.official.provenance.source &&
        Date.parse(injuries.official.provenance.publishedAt) < Date.parse(previousRelease);
      const useFallback = fallback?.length || Array.isArray(fallback) && !previousInjuries?.value?.length;
      const source = official ? olderOfficial ? null : injuries.official : useFallback ? injuries.fallback : null;
      // 寫入前依球員名排序，來源只是換排列順序時不會被當成資料變動。
      const injuryList = source && [...(official?.entries ?? fallback)].sort(byInjuryName);
      return { record:records[index] ?? prior?.[index]?.record ?? null,
        injuries:injuryList ? { value:injuryList, provenance:source.provenance,
          ...(official ? {complete:true, ...(official.available.length ? {available:official.available.toSorted()} : {})} : {}) } : previousInjuries ?? null };
    }) : null;
    const nbaDetails = nba ? {
      currentRecords:records,
      rest:restContext ? nbaRest(game,restContext.index,asOf,restContext) : null,
    } : {};
    const odds = oddsFor(game);
    const {espnOdds,backToBack,...fixture} = game;
    if (odds && game.status !== 'final') archiveOdds(archiveFor(game),{ ...game, odds },league.id);
    if (nba) nbaDetails.lineRates = nbaRates(game,archiveFor(game),excluded,fixtures);
    const internationalOpen = !nba && findOddsHistory(archiveFor(game),game)?.international?.open;
    const pregame = freezePregame(game,old,{
      lineup:nba ? lineup : lineup ? { ...lineup, value:lineup.value.starters, formations:lineup.value.formations,
        firstAt:lineup.provenance.updatedAt } : null,
      sides, ...(nba ? {} : { football:analysis ? { ...analysis, xg:gameXg(game,xg) } : null }),
    },game.timeValid !== false && untilStart <= 0);
    if (league.teams && !pregame.lineup && lineup) {
      pregame.lineup = {...lineup, value:lineup.value.starters, formations:lineup.value.formations, firstAt:lineup.provenance.updatedAt};
    }
    if (league.teams && !pregame.football && analysis) pregame.football = {...analysis,xg:gameXg(game,xg)};
    const knockoutScore = knockout?.data?.knockoutScore;
    const detailedScore = knockoutScore && !knockoutScore.ambiguousScore && knockout.data.score;
    const detailedLeg = knockoutScore ? {
      knockoutScore:Object.fromEntries(Object.entries(knockoutScore).map(([key,value]) => [key,value ?? game.knockoutScore?.[key]])),
      ...(detailedScore ? {score:detailedScore} : {}),
    } : {};
    return { ...fixture, ...nbaDetails, ...detailedLeg, ...(odds ? {odds} : {}), ...(internationalOpen ? {internationalOpen} : {}), pregame,
      stats:stats ?? (same(game.score,previousGame?.score ?? null) ? previousGame?.stats ?? null : null),
      ...(periodScores ? {periodScores} : {}),
      ...(extended ? {extended:true, regulationScore:game.regulationScore ?? regulation ?? null} : {}) };
  }));
  const scheduleSources = [...new Map(schedule.filter(result => result.data !== null)
    .map(({provenance}) => [provenance.source,provenance])).values()];
  return { id:league.id, name:league.name, sport:league.sport, games, next,
    schedule:{ status:knownSchedule ? 'ok' : scheduleSources.length ? 'partial' : 'missing', sources:scheduleSources },
    standings:table, ...(league.europe ? {freshStandings:standings.data !== null} : {}), tipoffEvents };
}

async function collectLottery(id, date, now, request, previous) {
  const fetchSource = (name,url,decode,parse,options) => request('lottery.' + id,name,url,decode,parse,options);
  let official;
  if (id === 'daily539') {
    const month = date.slice(0,7);
    const lastMonth = shift(month + '-01',-1).slice(0,7);
    const months = Number(date.slice(-2)) <= 7 ? [month,lastMonth] : [month];
    official = Promise.all(months.map(value => fetchSource('台灣彩券',officialTaiwan(value),json,taiwanResults)));
  } else if (id === 'marksix') {
    official = Promise.all([fetchSource('香港賽馬會',hkjc,json,hkjcResults,hkQuery)]);
  } else {
    official = Promise.all([fetchSource('加州彩券',officialCalifornia,json,californiaResults)]);
  }
  const sources = [...await official];
  for (const [name,url,parse] of sourcesLottery[id]) {
    sources.push(await fetchSource(name,url,identity,parse));
    const result = reconcile(id,sources.filter(row => row.data !== null),date,now,previous);
    if (id !== 'fantasy5' && result.status === 'verified' && result.groups[0]?.provenance.source === sources[0].provenance.source) return result;
  }
  const result = reconcile(id,sources.filter(row => row.data !== null),date,now,previous);
  if (previous?.localDate && (!result.localDate || previous.localDate > result.localDate)) return previous;
  if (previous?.localDate === result.localDate && previous.status === 'verified' && result.status === 'pending' &&
      same(result.groups[0]?.numbers, previous.groups[0]?.numbers) && result.groups[0]?.special === previous.groups[0]?.special) return previous;
  return result;
}

function validate(today, report, requireNfl = true) {
  const assert = (condition,message) => { if (!condition) throw new Error(message); };
  assert(/^\d{4}-\d{2}-\d{2}$/.test(today.date) && today.tomorrow === shift(today.date,1) &&
    today.timeZone === 'Asia/Taipei', '台灣日期或更新時間無效');
  const expected = leagues.filter(({id}) => requireNfl || id !== 'nfl' || today.leagues.some(row => row.id === id));
  assert(today.leagues.length === expected.length && expected.every(({id}) => today.leagues.some(row => row.id === id)), '缺少聯賽輸出');
  const teamName = team => assert(!team?.unmapped && /\p{Script=Han}/u.test(team?.name ?? '') &&
    (!team.name.includes('萊比錦')) &&
    (!team.name.includes('（') || team.name.split(/[（）]/).slice(0,2).map(word => word.replace(/\s/g,'')).every((word,i,words) => i === 0 || word !== words[0])),
    '隊名未正確對照：' + (team?.name || team?.key || '缺少隊名'));
  for (const league of today.leagues) {
    if (league.next) [league.next.away,league.next.home].forEach(teamName);
    league.standings?.value.forEach(row => teamName(row.team));
    const keys = new Set(), ids = new Set();
    for (const game of league.games) {
      [game.away,game.home].forEach(teamName);
      const key = fixtureKey(game);
      assert(!ids.has(game.id) && !keys.has(key) && [today.date,today.tomorrow].includes(day(game.start)), '賽事重複或日期錯誤');
      keys.add(key);
      ids.add(game.id);
      assert(game.away.name && game.home.name && game.provenance.url && ['scheduled','live','final','postponed','cancelled','unknown','abandoned'].includes(game.status),
        '賽事資料不完整');
      assert(game.score === null || (game.score.length === 2 && game.score.every(n => Number.isInteger(n) && n >= 0)), '比分無效');
    }
  }
  assert(today.lottery.length === 3 && Object.keys(lotteries).every(id => today.lottery.some(row => row.id === id)), '缺少彩球輸出');
  for (const draw of today.lottery) {
    assert(['missing','verified','pending','conflict'].includes(draw.status), '彩球狀態無效');
    assert(draw.status === 'missing' ? !draw.groups.length : draw.taiwanDate <= today.date &&
      draw.groups.length >= (draw.status === 'pending' ? 1 : 2), '彩球期別或核對來源無效');
  }
  assert(report.date === today.date && report.requests.length && report.requests.every(row =>
    /^https:\/\//.test(row.url) && ['ok','failed','unavailable'].includes(row.status) && row.attempts.length), '來源報告不完整');
}

async function storeLottery(dataDir, lottery) {
  for (const { recentDraws, ...row } of lottery.filter(draw => draw.status !== 'missing')) {
    const year = row.localDate.slice(0,4);
    const file = join(dataDir,'lottery',year + '.json');
    const previous = await read(file);
    const history = previous || { year, draws:[] };
    if (history.year !== year || !Array.isArray(history.draws)) throw new Error('彩球歷史格式無效');
    const exists = history.draws.some(old => old.id === row.id &&
      (old.localDate === row.localDate || (old.period !== null && row.period === old.period)));
    if (!exists) await writeChanged(file, { ...history, draws:[...history.draws,withoutTimes(row)] }, previous);
  }
}

export async function updateHockey({dataDir, file = join(dataDir,'hockey.json'), recent, ...options}) {
  const historyFile = join(dataDir,'hockey-history.json');
  const [previous,history] = await Promise.all([read(file),read(historyFile)]);
  const repaired = recent ? await sweepHockeyHistory(history,(await recent).games,options.request) : null;
  const latest = repaired?.history ?? history;
  if (latest && repaired) await writeChanged(historyFile,latest,history);
  const result = await collectHockey({dataDir,previous,history:latest,...options});
  if (result?.history) await writeChanged(historyFile,result.history,latest);
  if (result) await writeChanged(file,result.snapshot,previous);
  return result;
}

export async function build({ dataDir = directory, ledgerDir = join(dirname(resolve(dataDir)),'ledger'),
  fetcher = fetch, now = new Date(), date = day(now), interval = 300, pdfToText, nbaLineupSources = new Set(),
  footballOddsFile, footballHistoryDays } = {}) {
  const stamp = now.toISOString();
  const footballHistoryFrom = recentFootballStart(now,footballHistoryDays);
  const files = { today:join(dataDir,'today.json'), daily:join(dataDir,'daily',date + '.json'),
    report:join(dataDir,'sources-report.json'), js:join(dataDir,'today.js'), status:join(dataDir,'status.json'),
    nbaChanges:join(dataDir,'nba-changes.json') };
  const [prior, priorDaily, priorReport, previousDay, priorStatus] = await Promise.all([
    read(files.today),read(files.daily),read(files.report),read(join(dataDir,'daily',shift(date,-1) + '.json')),read(files.status)
  ]);
  const previewDir = join(dataDir,'football-preview');
  const priorPreviews = new Map(await Promise.all((await listFiles(previewDir)).filter(file =>
    /^\d{4}-\d{2}-\d{2}\.json$/.test(file) && file >= date + '.json').map(async file =>
    [file.slice(0,-5),await read(join(previewDir,file))])));
  const previousLottery = prior?.lottery ?? [];
  const seasons = new Set([-1,0,1].map(offset => footballSeason(shift(date,offset) + 'T00:00:00+08:00')));
  const archives = async (subdir,keys) => new Map(await Promise.all(keys.map(async key => {
    const file = join(dataDir,subdir,key + '.json');
    const prior = await read(file);
    return [key,{ file,prior,games:[...(prior?.games ?? [])] }];
  })));
  const ledgers = await readLedgerFiles(ledgerDir);
  const oddsData = {
    history:await archives('odds-history',leagues.flatMap(({id}) => [...seasons].map(season =>
      id === 'nfl' ? nflInternationalHistory(season).slice(0,-5) : id + '-' + season))),
    nflTaiwan:new Map(await Promise.all([...seasons].map(async season =>
      [season,(await read(join(dataDir,'odds-history','nfl-' + season + '.json')))?.games ?? []]))),
    nba:await archives('nba-lines',[...seasons]),
    nbaOfficial:new Map(await Promise.all([...seasons].map(async season => [
      season, await read(join(dataDir,'nba-line-snapshots',season + '.json'))
    ]))),
    footballOfficial:await loadOddsSnapshots(footballOddsFile),
    nbaObservations:[],
    missing:new Set(), lists:new Map(), ledgers, exclusions:await loadLedgerExclusions(ledgerDir,ledgers)
  };
  const footballLines = new Map(await Promise.all([...seasons].map(async season => {
    const file = join(dataDir,'football-lines',season + '.json');
    const prior = await read(file);
    return [season,{ file, prior, games:[...(prior?.games ?? [])] }];
  })));
  const footballMatches = async (subdir,years = seasons) => new Map(await Promise.all([...years].map(async season => {
    const file = join(dataDir,subdir,season + '.json');
    const prior = await read(file);
    return [season,{ file, prior, matches:{ ...prior } }];
  })));
  const [footballXg,footballHistory] = await Promise.all([
    footballMatches('football-xg'),
    footballMatches('football-history',new Set([...seasons,footballSeason(footballHistoryFrom)])),
  ]);
  const missingPlayerNames = new Map();
  const requests = [], request = phase1Requester(fetcher,stamp,requests,interval,pdfToText);
  const leagueHistoryFrom = recentResultStart(now);
  const scoreboards = Object.fromEntries(Object.entries(resultLeagues).map(([id,league]) =>
    [id,leagueScoreboard(league,leagueHistoryFrom,now,request)]));
  const nflHistoryUpdate = scoreboards.nfl.then(async ({games}) => {
    for (const [season,rows] of Map.groupBy(games.filter(game => game.status === 'final'),game => game.season)) {
      await saveNflResults(dataDir,season,rows);
    }
  }).catch(error => console.warn('NFL 逐場比分更新失敗，沿用上次資料：' + error.message));
  const hockeyUpdate = updateHockey({date,stamp,request,dataDir,recent:scoreboards.nhl}).catch(error => {
    console.warn('冰球資料更新失敗，沿用上次快照：' + error.message);
  });
  const saved = { ...previousDay?.pregame, ...prior?.pregame, ...priorDaily?.pregame };
  const previewLeagues = new Map();
  for (const config of leagues.filter(league => league.europe)) {
    const rows = [...priorPreviews.values()].flatMap(snapshot => snapshot?.leagues?.find(row => row.id === config.id)?.games ?? []);
    const fromSnapshot = [...new Map(rows.filter(game => game.pregame).map(game => [game.id,game])).values()].map(game => ({
      id:game.id,start:game.start,teams:gamesKey(game),pregame:game.pregame
    }));
    const recent = saved[config.id] ?? [];
    const currentIds = new Set(recent.map(game => game.id));
    saved[config.id] = [...recent,...fromSnapshot.filter(game => !currentIds.has(game.id))];
    const current = prior?.leagues.find(row => row.id === config.id);
    previewLeagues.set(config.id,{...current,games:[...(current?.games ?? []),...rows]});
  }
  const nbaHistory = Promise.all((await listFiles(join(dataDir,'daily')))
    .filter(file => /^\d{4}-\d\d-\d\d\.json$/.test(file) && file >= shift(date,-14) + '.json' && file <= date + '.json')
    .sort().map(async file => {
      const snapshot = await read(join(dataDir,'daily',file));
      return snapshot?.leagues.find(league => league.id === 'nba')?.games.filter(game => game.status === 'final') ?? [];
    })).then(rows => rows.flat());
  const [sports, lottery, inventories, recentResults, nbaRecent] = await Promise.all([
    Promise.all(leagues.map(league => league.id === 'nfl' ?
      collectNfl(league,date,stamp,request,saved.nfl ?? [],prior?.leagues.find(row => row.id === 'nfl'),
        priorDaily?.leagues.find(row => row.id === 'nfl')?.games,oddsData,dataDir) :
      collectLeague(league,date,stamp,request,saved[league.id] ?? [],
      previewLeagues.get(league.id) ?? prior?.leagues.find(row => row.id === league.id),footballLines,
      previousDay?.leagues.find(row => row.id === league.id)?.games,
      footballXg,missingPlayerNames,oddsData,priorDaily?.leagues.find(row => row.id === league.id)?.games,nbaHistory,nbaLineupSources,footballHistory))),
    Promise.all(Object.keys(lotteries).map(id => collectLottery(id,date,stamp,request,previousLottery.find(row => row.id === id)))),
    Promise.all(leagues.filter(league => league.europe && date >= league.openingDay)
      .map(async league => [league.id,await europeSeasonSchedule(league,date,request)])),
    Promise.all(footballCompetitions.map(league => footballScoreboard(league,footballHistoryFrom,now,request))),
    scoreboards.nba,nflHistoryUpdate,hockeyUpdate,
  ]);
  const domestic = new Map(sports.filter(league => league.sport === 'football' && !previewLeagues.has(league.id) && league.standings)
    .map(league => [league.id,league.standings.value]));
  const enriched = await Promise.all(inventories.map(async ([id,inventory]) => {
    const index = sports.findIndex(league => league.id === id);
    const result = await enrichEurope(sports[index],inventory,domestic,date,request);
    sports[index] = result.league;
    return {...result,complete:inventory.complete};
  }));
  const domesticPreviews = await refreshDomesticPreviews(priorPreviews,request,oddsData,+now);
  for (const [index,config] of footballCompetitions.entries()) {
    const collected = sports.find(league => league.id === config.id);
    const inventory = inventories.find(([id]) => id === config.id)?.[1];
    const priorGames = previousDay?.leagues.find(row => row.id === config.id)?.games ?? [];
    const recent = recentResults[index].games;
    const observed = new Map(recent.map(game => [standingKey(config,game),game]));
    for (const [season,games] of Map.groupBy(recent,game => footballSeason(game.start))) {
      repairFootballResults(footballHistory.get(season).matches,config,games);
    }
    // 保存超出回掃區間的歐戰比分。逐日或舊快照仍可補缺，有分歧時以回掃比分為準。
    for (const game of [...collected.games,...inventory?.games ?? [],...priorGames]) {
      const key = standingKey(config,game);
      const archive = footballHistory.get(footballSeason(game.start))?.matches;
      if (!archive) continue;
      const previous = archive[key];
      const current = observed.get(key);
      if (current && (current.status !== 'final' || !previous)) continue;
      if (previous?.start && Date.parse(previous.start) !== Date.parse(game.start)) continue;
      rememberStandingGame(archive,config,game,{datesOnly:!!previous});
    }
  }
  const nbaTipoff = await repairNbaTipoff({dataDir,stamp,request,games:nbaRecent.games,limit:24,
    candidates:sports.find(league => league.id === 'nba').tipoffEvents,
  });
  const nbaGames = sports.find(league => league.id === 'nba').games;
  const nbaArchives = new Map();
  const loadNbaArchive = async season => {
    if (nbaArchives.has(season)) return nbaArchives.get(season);
    let archive = null;
    try {
      archive = await read(join(dataDir,'nba-tipoff',season + '.json'));
      if (archive) verifyTipoff(archive,season);
    } catch (error) {
      console.warn('美國職籃球季資料讀取失敗，沿用賽前快照：' + error.message);
      archive = null;
    }
    nbaArchives.set(season,archive);
    return archive;
  };
  await captureNbaMargins(nbaGames.filter(game => !hasPendingTeam(game)),stamp,footballSeason,loadNbaArchive);
  await captureNbaCardNotes(nbaGames,footballSeason,loadNbaArchive,
    async () => ({...await read(join(dataDir,'nba-tipoff','player-names.json')),
      ...await read(join(dataDir,'nba-tipoff','player-names-unlisted.json'))}),stamp);
  for (const [season,rows] of Map.groupBy(oddsData.nbaObservations,row => footballSeason(row.start))) {
    await storeLineObservations(dataDir,season,rows);
  }
  const pregame = Object.fromEntries(sports.map(league => {
    const prior = (saved[league.id] ?? []).filter(row => day(row.start) >= date);
    const current = league.games.filter(game => !hasPendingTeam(game))
      .map(game => ({ id:game.id, start:game.start, teams:gamesKey(game), pregame:game.pregame }));
    return [league.id, [...current, ...prior.filter(row => !league.games.some(game => game.id === row.id) &&
      !current.some(game => game.teams === row.teams && day(game.start) === day(row.start)))]];
  }));
  const missingOddsTeams = [...oddsData.missing].sort();
  if (missingOddsTeams.length) console.log('盤口隊名未對照：\n' + missingOddsTeams.join('\n'));
  const report = { date, generatedAt:stamp, missingOddsTeams, requests:requests.toSorted((a,b) => a.item.localeCompare(b.item) || a.url.localeCompare(b.url)) };
  const previousNba = new Map(nbaGames.map(game => [game.id,recoverPregame(game,saved.nba ?? [])]));
  const changes = nbaChanges(nbaGames,previousNba,prior?.nbaChanges,stamp);
  const today = withoutTimes({ schema:1, date, tomorrow:shift(date,1), timeZone:'Asia/Taipei',
    leagues:sports.map(({schedule,tipoffEvents,freshStandings,...league}) => league), lottery, pregame, ...(changes.length ? {nbaChanges:changes} : {}) });
  validate(today,report);
  for (const [season,{file,prior,games}] of [...footballLines,...oddsData.nba]) {
    if (games.length) await writeChanged(file,{ season, games:games.toSorted((a,b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id)) },prior);
  }
  for (const [key,{file,prior,games}] of oddsData.history) {
    const [,league,season] = key.match(/^(.+)-(\d{4})$/);
    if (games.length) await writeChanged(file,{ league:league === 'nfl-pinnacle' ? 'nfl' : league, season:Number(season),
      games:games.toSorted((a,b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id)) },prior);
  }
  for (const {file,prior,matches} of [...footballXg.values(),...footballHistory.values()]) {
    if (Object.keys(matches).length) await writeChanged(file,matches,prior);
  }
  const changed = snapshotSignature(today) !== snapshotSignature(prior);
  const published = changed ? today : prior;
  const schedule = Object.fromEntries(sports.map(league => [league.id,withoutTimes(league.schedule)]));
  const times = {}, publishedTimes = {};
  const observations = new Map(report.requests.filter(row => row.status === 'ok').map(row => [row.url,row]));
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    if (value.source && value.url) {
      const {url,updatedAt} = value;
      const observation = observations.get(url);
      times[url] = observation?.updatedAt ?? priorStatus?.sources?.[url] ?? updatedAt ?? times[url] ?? null;
      const release = observation ? observation.publishedAt : priorStatus?.published?.[url] ?? value.publishedAt;
      if (release) publishedTimes[url] = release;
    }
    Object.values(value).forEach(visit);
  };
  visit({sports,lottery});
  visit({published,schedule});
  // 積分榜備援與賽程共用網址，因此只採用成功解析積分榜的時間。
  const standings = Object.fromEntries(sports.filter(league =>
    leagues.find(({id}) => id === league.id)?.europe).flatMap(({id,standings:table}) => {
    if (!table) return [];
    const updatedAt = table.provenance.updatedAt ?? priorStatus?.standings?.[id]?.updatedAt ??
      priorStatus?.sources?.[table.provenance.url];
    return updatedAt ? [[id,{updatedAt}]] : [];
  }));
  const previewUpdates = datePreviews({date,stamp,leagues:enriched,prior:priorPreviews});
  for (const [key,rows] of domesticPreviews) {
    if (!rows.length) continue;
    const snapshot = previewUpdates.get(key) ?? priorPreviews.get(key);
    previewUpdates.set(key,{...snapshot,snapshotAt:stamp,leagues:snapshot.leagues.map(league =>
      rows.find(row => row.id === league.id) ?? league)});
  }
  const footballPreviews = {...priorStatus?.footballPreviews};
  const previewContent = value => {
    const {snapshotAt,standingsUpdatedAt,...data} = value ?? {};
    return data;
  };
  for (const [key,snapshot] of previewUpdates) {
    const previous = priorPreviews.get(key);
    for (const league of snapshot.leagues) league.games = league.games.map(game => {
      if (game.status !== 'scheduled' || game.pregame?.locked || Date.parse(game.start) <= now.getTime()) return game;
      const captured = capturedFootballMarket(game,oddsData.footballOfficial,now.getTime());
      if (!captured || latestTaiwanMarket(captured,game.odds?.taiwan) !== captured) return game;
      return {...game,odds:{...game.odds,taiwan:captured}};
    });
    const changed = !same(previewContent(snapshot),previewContent(previous));
    if (changed) await writeFootballPreviewSnapshot(join(previewDir,key + '.json'),withoutTimes(snapshot));
    footballPreviews[key] = {updatedAt:stamp, snapshotAt:changed ? stamp : previous.snapshotAt};
  }
  const lineups = report.requests.filter(row => row.item.includes('.lineup.'));
  const lineupFailures = [...new Set(lineups.filter(row => row.status === 'failed' &&
    !lineups.some(other => other.item === row.item && other.status !== 'failed'))
    .map(row => row.item.split('.lineup.')[1]))];
  const complete = sports.filter(league => league.id !== 'nfl').every(league => league.schedule.status === 'ok') &&
    lottery.every(draw => report.requests.some(row => row.item === 'lottery.' + draw.id && row.status === 'ok' && row.count > 0));
  const status = { date, attemptedAt:stamp, complete, lastSuccessAt:complete ?
    report.requests.reduce((latest,row) => row.status === 'ok' && !row.item.startsWith('nfl.') && row.updatedAt > latest ? row.updatedAt : latest,stamp) :
    priorStatus ? priorStatus.lastSuccessAt : prior?.generatedAt ?? null,
    schedule, standings, ...(Object.keys(footballPreviews).length ? {footballPreviews} : {}),
    ...(priorStatus?.integrity ? {integrity:priorStatus.integrity} : {}),
    ...(priorStatus?.footballCorners ? {footballCorners:priorStatus.footballCorners} : {}),
    ...(priorStatus?.footballCards ? {footballCards:priorStatus.footballCards} : {}), sources:times, published:publishedTimes, lineupFailures,
    outcomes:report.requests.map(({item,source,status,updatedAt}) => [item,source,status,updatedAt]),
    firstSeen: Object.fromEntries(lottery.filter(draw => draw.localDate).map(draw => {
      const key = draw.id + '/' + draw.localDate;
      return [key,priorStatus?.firstSeen?.[key] ?? draw.firstSeenAt ?? stamp];
    })) };
  if (changed) await atomic(files.today,jsonText(today));
  await writeChanged(files.daily,published,priorDaily);
  const expectedJs = jsText(published);
  await writeChanged(files.nbaChanges,published.nbaChanges ?? [],await read(files.nbaChanges));
  let previousJs;
  try { previousJs = await readFile(files.js,'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previousJs !== expectedJs) await atomic(files.js,expectedJs);
  await storeLottery(dataDir,lottery);
  if (!isDeepStrictEqual(reportContent(report),reportContent(priorReport))) {
    await atomic(files.report,jsonText(reportContent(report)));
  }
  await atomic(files.status,JSON.stringify(status) + '\n');
  await writeFootballCornerPreviews({dataDir,now}).catch(error =>
    console.warn('::warning::足球賽前角球更新失敗：' + error.message));
  await writePregameData(dataDir,new Date(stamp),missingPlayerNames,footballOddsFile).catch(error =>
    console.warn('::warning::單場賽前資料更新失敗：' + error.message));
  return { today,report,changed,nbaTipoff };
}

async function listFiles(dir) {
  try { return await readdir(dir); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

async function listJsonFiles(dir, prefix = '') {
  let entries;
  try { entries = await readdir(dir, {withFileTypes: true}); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const files = [];
  for (const entry of entries) {
    const rel = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) files.push(...await listJsonFiles(join(dir, entry.name), rel));
    else if (entry.name.endsWith('.json')) files.push(rel);
  }
  return files;
}

async function readBytes(file) {
  try { return await readFile(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function commitPlan({dataDir = directory, baselineDir, now = new Date()} = {}) {
  if (!baselineDir) throw new Error('--commit-plan 需要 PHASE1_BASELINE_DIR 指向抓取前的資料目錄');
  const files = ['today.json','today.js','nba-changes.json','hockey.json','hockey-history.json','nfl-touchdowns.json','sources-report.json',
    'basketball-v2-preview.json','football-v2-preview.json','hockey-v2-preview.json','tennis-v2-preview.json','hockey-v2-names.json','phase1-site.json'];
  for (const subdir of ['daily','lottery','hockey-lottery','football-lines','football-xg','football-history','nba-lines','odds-history','odds-backfill','cover-rates','nba-tipoff','nba-line-snapshots','football-preview','nfl-history',pregameDirectory,...cornerDirectories,...cardDirectories,cardFixtureDirectory]) {
    const names = await Promise.all([baselineDir,dataDir].map(dir => listFiles(join(dir,subdir))));
    for (const name of new Set(names.flat())) {
      if (name.endsWith('.json') || subdir === 'cover-rates' && name === 'snapshot.js') files.push(join(subdir,name));
    }
  }
  for (const subdir of ['basketball-v2','football-v2','hockey-v2','tennis-v2']) {
    const names = await Promise.all([baselineDir,dataDir].map(dir => listJsonFiles(join(dir,subdir))));
    for (const name of new Set(names.flat())) files.push(join(subdir,name));
  }
  // 只有來源紀錄變（例如某來源 200／403 來回跳）不算賽事資料變動：等心跳時才連同資料一起提交，避免每 15 分鐘發布一次。
  let reportChanged = false;
  for (const file of files) {
    const [before,after] = await Promise.all([baselineDir,dataDir].map(dir => readBytes(join(dir,file))));
    if (before ? !after || !before.equals(after) : after) {
      if (file === 'sources-report.json') { reportChanged = true; continue; }
      return 'full';
    }
  }
  const [before,after] = await Promise.all([baselineDir,dataDir].map(dir => read(join(dir,'status.json'))));
  const auditChanged = before?.footballCorners?.audit?.attemptedAt !== after?.footballCorners?.audit?.attemptedAt;
  const cornerState = value => {
    const row = value?.footballCorners;
    return row && [row.expected,row.stored,row.halfAvailable,row.lines?.perLeague,
      Object.entries(row.sourceStatus ?? {}).map(([source,state]) => [source,state.stopped ?? null,state.lastError ?? null])];
  };
  if (!isDeepStrictEqual(before?.integrity,after?.integrity)) return reportChanged ? 'full' : 'heartbeat';
  const last = Date.parse(before?.lastSuccessAt);
  const latest = Date.parse(after?.lastSuccessAt);
  const standingsDue = Object.entries(after?.standings ?? {}).some(([id,{updatedAt}]) => {
    const prior = Date.parse(before?.standings?.[id]?.updatedAt);
    return !Number.isFinite(prior) || (Date.parse(updatedAt) > prior && now - prior >= 55*60000);
  });
  const previewsDue = Object.entries(after?.footballPreviews ?? {}).some(([date,{updatedAt}]) => {
    const prior = Date.parse(before?.footballPreviews?.[date]?.updatedAt);
    return !Number.isFinite(prior) || (Date.parse(updatedAt) > prior && now - prior >= 55*60000);
  });
  if (standingsDue || previewsDue || Number.isFinite(latest) &&
      (!Number.isFinite(last) || (latest > last && now - last >= 55*60000))) return reportChanged ? 'full' : 'heartbeat';
  if (auditChanged || !isDeepStrictEqual(cornerState(before),cornerState(after)) ||
      !isDeepStrictEqual(before?.footballCards,after?.footballCards)) return 'heartbeat';
  return 'none';
}

async function verifyCornerArchives(dataDir) {
  const validDate = at => Number.isFinite(Date.parse(at));
  for (const dir of cornerDirectories) for (const file of (await listFiles(join(dataDir,dir))).filter(name => name.endsWith('.json'))) {
    const archive = await read(join(dataDir,dir,file));
    if (!archive || archive.season + '.json' !== file || !archive.matches || Array.isArray(archive.matches) ||
        !validDate(archive.updatedAt)) throw new Error('足球角球年度檔無效：' + file);
    for (const [key,row] of Object.entries(archive.matches)) {
      const validGame = cornerLeagues.has(row?.league) && validDate(row.start) && validDate(row.observedAt) &&
        Date.parse(row.observedAt) <= Date.parse(archive.updatedAt) && row.teams?.length === 2 &&
        row.teams[0] !== row.teams[1] && row.teams.every(id => /^\d+$/.test(id) && Number(id) > 0);
      const periods = line => ['full','half'].every(period => line?.[period] &&
        Object.entries(line[period]).every(([kind,value]) => ['total','spread'].includes(kind) && validCornerLine(value,kind))) &&
        Boolean(Object.keys(line.full).length || Object.keys(line.half).length);
      const valid = validGame && (dir === 'football-corner-lines' ?
        /^\d+$/.test(key) && Date.parse(row.firstSeenAt) <= Date.parse(row.observedAt) &&
          Date.parse(row.observedAt) < Date.parse(row.start) && periods(row) && periods(row.first) :
        /^\d+$/.test(row.eventId) && key === row.league + '/' + row.eventId &&
          (cornerPair(row.full) || row.full === null && row.reason === 'unverified-regulation') &&
          (row.half === null || cornerPair(row.half) && row.half.every((value,i) => value <= row.full?.[i])) &&
          (row.endedAt == null || Date.parse(row.start) < Date.parse(row.endedAt) &&
            Date.parse(row.endedAt) <= Date.parse(row.observedAt)));
      if (!valid) throw new Error('足球角球賽事資料無效：' + key);
    }
  }
}

export async function verify(dataDir = directory) {
  await verifyCornerArchives(dataDir);
  const hockey = await read(join(dataDir,'hockey.json'));
  const hockeyHistory = await read(join(dataDir,'hockey-history.json'));
  if (hockey || hockeyHistory) verifyHockey(hockey,hockeyHistory);
  const nflTouchdowns = await read(join(dataDir,'nfl-touchdowns.json'));
  if (nflTouchdowns !== null) verifyNflTouchdownCache(nflTouchdowns);
  for (const file of (await listFiles(join(dataDir,'nfl-history'))).filter(name => name.endsWith('.json'))) {
    await verifyNflResults(join(dataDir,'nfl-history',file),file);
  }
  const today = await read(join(dataDir,'today.json'));
  const report = await read(join(dataDir,'sources-report.json'));
  validate(today,report,false);
  const status = await read(join(dataDir,'status.json'));
  if (!status || status.date !== today.date || !Number.isFinite(Date.parse(status.attemptedAt)) ||
      status.lastSuccessAt !== null && !Number.isFinite(Date.parse(status.lastSuccessAt))) throw new Error('更新狀態無效');
  for (const [date,{updatedAt,snapshotAt}] of Object.entries(status.footballPreviews ?? {})) {
    const snapshot = await read(join(dataDir,'football-preview',date + '.json'));
    if (snapshot?.schema !== 1 || snapshot.date !== date || snapshot.tomorrow !== shift(date,1) ||
        snapshot.snapshotAt !== snapshotAt || !Number.isFinite(Date.parse(updatedAt)) ||
        !snapshot.leagues?.length ||
        snapshot.leagues.some(row => !Array.isArray(row.games) ||
          row.games.some(game => ![date,snapshot.tomorrow].includes(day(game.start))))) {
      throw new Error('指定日期預覽無效：' + date);
    }
  }
  const daily = await read(join(dataDir,'daily',today.date + '.json'));
  const offline = await readFile(join(dataDir,'today.js'),'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const feedErrors = [
    !same(today,daily) && 'today.json / daily/' + today.date + '.json',
    offline !== jsText(today) && 'today.json / today.js',
  ].filter(Boolean);
  if (feedErrors.length) throw new Error(today.date + ' 輸出不一致：' + feedErrors.join('；'));
  const changes = await read(join(dataDir,'nba-changes.json'));
  if (!isDeepStrictEqual(changes ?? [],today.nbaChanges ?? [])) {
    throw new Error('NBA 賽前異動與當日資料不一致');
  }
  const archives = await readdir(join(dataDir,'lottery')).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const file of archives) {
    const { year,draws } = await read(join(dataDir,'lottery',file));
    const periods = new Set(), dates = new Set();
    for (const draw of draws) {
      const date = draw.id + '/' + draw.localDate;
      const period = draw.id + '/' + draw.period;
      if (file !== year + '.json' || !draw.localDate.startsWith(year) || dates.has(date) ||
        (draw.period && periods.has(period))) throw new Error('彩球歷史日期或期號重複');
      dates.add(date);
      if (draw.period) periods.add(period);
    }
  }
  for (const file of (await listFiles(join(dataDir,'odds-history'))).filter(name => name.endsWith('.json'))) {
    const history = await read(join(dataDir,'odds-history',file));
    if (/^nfl-\d{4}\.json$/.test(file)) {
      verifyNflHistory(file, history);
      continue;
    }
    const {league,season,games} = history;
    if (file !== (league === 'nfl' ? nflInternationalHistory(season) : league + '-' + season + '.json') || !leagues.some(row => row.id === league) || !Array.isArray(games) ||
        new Set(games.map(row => row.id)).size !== games.length || games.some(row => !row.id || !row.away || !row.home ||
          row.league !== league || !Number.isFinite(Date.parse(row.start)) || footballSeason(row.start) !== season ||
          ![row.taiwan,row.international].some(market => market?.open && market?.close) ||
          row.score !== null && !(row.score?.length === 2 && row.score.every(score => Number.isInteger(score) && score >= 0)))) {
      throw new Error('盤口歷史格式無效或賽事重複：' + file);
    }
  }
  for (const file of await listFiles(join(dataDir,'nba-tipoff'))) {
    if (/^\d{4}\.json$/.test(file)) verifyTipoff(await read(join(dataDir,'nba-tipoff',file)),Number(file.slice(0,4)));
  }
  const lineFiles = await listFiles(join(dataDir,'nba-line-snapshots'));
  for (const season of new Set(lineFiles.flatMap(file => file.match(/^(\d{4})(?:-totals)?\.json$/)?.[1] ?? []))) {
    await verifyStoredLineObservations(dataDir,Number(season));
  }
  await verifyPregameData(dataDir,today);
  return today;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dataDir = process.env.PHASE1_DATA_DIR || directory;
  if (process.argv.includes('--verify')) {
    const today = await verify(dataDir);
    console.log(today.date + ' 輸出驗證通過');
  } else if (process.argv.includes('--commit-plan')) {
    console.log(await commitPlan({dataDir,baselineDir:process.env.PHASE1_BASELINE_DIR}));
  } else {
    const override = process.env.PHASE1_NOW;
    if (override !== undefined && (!/^\d{4}-\d{2}-\d{2}T/.test(override) || !/(Z|[+-]\d{2}:\d{2})$/.test(override) ||
        !Number.isFinite(Date.parse(override)))) throw new Error('PHASE1_NOW 須為含時區的 ISO 時間');
    // NBA 先發預設只開 ESPN（站上比分、傷兵本來就用同一個公開來源，開賽前 90 分鐘內才查）。
    // NBA 官方先發資料的再發布條款未確認，維持關閉；需要時用 PHASE1_NBA_LINEUP_SOURCES 指定（空字串為全關）。
    const nbaLineupSources = new Set((process.env.PHASE1_NBA_LINEUP_SOURCES ?? 'espn').split(',').map(source => source.trim()));
    const now = override === undefined ? new Date() : new Date(override);
    if (process.argv.includes('--pregame-only')) {
      console.log('單場賽前資料更新 '+await writePregameData(dataDir,now,undefined,process.env.PHASE1_FOOTBALL_ODDS_FILE)+' 份');
    } else {
    const { today,report,changed,nbaTipoff } = await build({dataDir,nbaLineupSources,now,footballOddsFile:process.env.PHASE1_FOOTBALL_ODDS_FILE});
    if (nbaTipoff.requested) console.log(`NBA 開局摘要 ${nbaTipoff.requested} 場 · 新增 ${nbaTipoff.added} 場 · 待補 ${nbaTipoff.failed.length} 場`);
    console.log(`${today.date} 台灣時間 · ${today.leagues.flatMap(row => row.games).length} 場（今日、明日） · ${report.requests.length} 筆來源紀錄 · ${changed ? '資料已更新' : '內容未變'}`);
    }
  }
}
