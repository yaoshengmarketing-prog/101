import { execFileSync } from 'node:child_process';
import { closeSync, openSync, unlinkSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { loadOddsSnapshots, LOTTERY, SCOREBOARD, snapshotMarkets } from '../../../football/scripts/official-odds.mjs';
import { footballSeason } from './football-pregame.mjs';
import { capturedNbaMarket, observedMarkets, storeLineObservations } from './nba-line-snapshots.mjs';
import { captureTime, lotteryRawFile, readBrowserCapture, storeRawLotteryGames, validDate } from './lottery-capture-import.mjs';
import { importNflRawOdds } from './nfl-odds.mjs';
import { hockeyLotteryMarket, hockeyScoreboardFile, loadHockeyLottery, matchesHockeyScoreboard, mergeHockeyLottery,
  pairScoreboardHockey, scoreboardHockeyMarket, syncHockeyV2Lottery } from './hockey-lottery.mjs';
import { teamKey as hockeyTeamKey } from './hockey.mjs';
import { freshness, planLotteryFiles } from './lottery-file-store.mjs';
import { findOddsHistory, leagueIds, matchOdds, nflTaiwanOdds, officialFootballLeague, officialFootballTournament, parseOfficialFootball, parseTaiwanList, parseTaiwanMarket, taiwanTeamsMapped } from './odds.mjs';
import { taiwanObservations } from './snapshot-nba-taiwan.mjs';
import { lotteryLeague } from './lottery-leagues.mjs';
import { day, shift } from './sports.mjs';

const repo = fileURLToPath(new URL('../../..',import.meta.url));
const endpoint = new URL('/services/content/get',LOTTERY);
const sportCode = {nba:'BKB',football:'FBL'};
const scoreboardSports = {nba:'basketball',football:'football',nhl:'ice_hockey'};
const requestLimit = 80;
const interval = 5000;
const json = body => JSON.stringify(body,null,2) + '\n';

async function read(file) {
  try { return await readFile(file,'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

class SourceBlocked extends Error {}

function parseResponse({status,payload,body='',capturedAt,challenge=false},now) {
  if ([403,429].includes(status) || challenge ||
      /just a moment|cf-chl-|^\s*</i.test(body.slice(0,4096)) ||
      /captcha|challenge|robot|verif/i.test(String(payload?.errorType ?? ''))) {
    throw new SourceBlocked('台灣運彩來源已擋下請求（HTTP ' + status + ' 或驗證頁）');
  }
  if (status !== 200) throw new Error('台灣運彩 HTTP ' + status + '，已停止本輪');
  let data;
  try { data = payload ?? JSON.parse(body); }
  catch { throw new Error('台灣運彩回應無法解析為 JSON'); }
  if (/captcha|challenge|robot|verif/i.test(String(data?.errorType ?? ''))) {
    throw new SourceBlocked('台灣運彩回應要求驗證');
  }
  if (data?.errorType === 'CONTENT_NOT_FOUND') data = {data:[]};
  if (data?.errorType || !Array.isArray(data?.data)) throw new Error('台灣運彩回應缺少賽事清單');
  const time = Date.parse(capturedAt);
  if (!Number.isFinite(time) || time > now) throw new Error('盤口擷取時間無效');
  return {data,capturedAt:new Date(time).toISOString()};
}

async function fetchOfficial(fetcher,sport,date) {
  const response = await fetcher(endpoint.href,{
    method:'POST',credentials:'omit',redirect:'manual',signal:AbortSignal.timeout(18000),
    headers:{'Content-Type':'application/json',Accept:'application/json',Origin:endpoint.origin,Referer:LOTTERY},
    body:JSON.stringify({
      contentId:{type:'eventListBySportTypeDay',id:sportCode[sport] + '/' + date.replaceAll('-','') + '/0/500/D'},
      clientContext:{language:'ZH',ipAddress:'0.0.0.0'}
    })
  });
  const status = response.status;
  const challenge = response.headers.get('cf-mitigated') === 'challenge';
  if ([403,429].includes(status) || challenge) {
    await response.body?.cancel().catch(() => {});
    throw new SourceBlocked('台灣運彩來源已擋下請求（HTTP ' + status + '）');
  }
  const body = await response.text();
  return {status,body,capturedAt:new Date().toISOString()};
}

async function fetchScoreboard({fetcher,sports,dates,maxRequests,onBlock}) {
  let requests = 0, nextRequestAt = 0;
  const requested = new Set();
  const requestKey = url => {
    const key = new URL(url,SCOREBOARD);
    key.hash = '';
    key.searchParams.sort();
    return key.href;
  };
  async function get(url) {
    const key = requestKey(url);
    if (requested.has(key)) throw new Error('運彩戰情室分頁重複：' + url);
    if (requests >= maxRequests) throw new Error('運彩戰情室已達 ' + maxRequests + ' 筆請求上限，整輪停止');
    for (let remaining = nextRequestAt - performance.now(); remaining > 0; remaining = nextRequestAt - performance.now()) {
      await delay(Math.ceil(remaining));
    }
    requested.add(key);
    requests++;
    const response = await fetcher(url,{
      method:'GET',credentials:'omit',redirect:'manual',signal:AbortSignal.timeout(18000),headers:{Accept:'text/html'}
    });
    nextRequestAt = performance.now() + interval;
    const status = response.status;
    const challenge = /challenge|captcha|verif|security[-_]check/i.test(response.headers.get('location') ?? '') ||
      response.headers.get('cf-mitigated')?.toLowerCase() === 'challenge';
    const blocked = () => new SourceBlocked('運彩戰情室來源已擋下請求（HTTP ' + status + ' 或驗證頁）：' + url);
    if ([403,429].includes(status) || challenge) {
      await response.body?.cancel().catch(() => {});
      throw blocked();
    }
    const html = await response.text();
    const title = html.match(/<title\b[^>]*>([^<]*)<\/title>/i)?.[1] ?? '';
    if (/just a moment|attention required|access denied|security check|challenge|verif|驗證|人機/i.test(title) ||
        /cf-chl-|challenge-(?:platform|form)|cf-turnstile|g-recaptcha|h-captcha/i.test(html) ||
        /verify (?:that )?you are (?:a )?human|checking your browser|enable javascript and cookies to continue|驗證(?:您|你)是(?:真人|人類)|人機驗證/i.test(html)) throw blocked();
    if (status !== 200) throw new Error('運彩戰情室 HTTP ' + status + '，已停止本輪');
    nextRequestAt = performance.now() + interval;
    return {html,capturedAt:new Date().toISOString()};
  }

  const bySport = new Map();
  for (const sport of sports) {
    const listSport = scoreboardSports[sport];
    const events = new Map();
    let preferFullList = sport === 'nhl';
    // 每日清單只列當天賽事；抓明天以後的 NBA 或足球時，接著讀完整賽程。
    const future = sport !== 'nhl' && dates.some(requestedDate => requestedDate > day(Date.now()));
    let pendingFullList, foundFullList = false;
    try {
      for (let path = '/events?sport=' + listSport; path;) {
        const pageUrl = new URL(path,SCOREBOARD);
        if (pageUrl.origin !== SCOREBOARD || pageUrl.pathname !== '/events' || pageUrl.searchParams.get('sport') !== listSport)
          throw new Error('運彩戰情室賽前分頁連結無效，已停止本輪');
        pageUrl.hash = '';
        const {html} = await get(pageUrl.href);
        const {games,next,fullList,unknownNext} = parseTaiwanList(html);
        for (const row of games) {
          if (!row.path.startsWith('/events/' + listSport + '/') || row.final || !dates.includes(day(row.start))) continue;
          if (sport === 'nhl' && row.date !== day(row.start)) continue;
          if (events.has(row.path) && !isDeepStrictEqual(events.get(row.path),row)) events.set(row.path,null);
          else if (!events.has(row.path)) events.set(row.path,row);
        }
        const full = preferFullList && fullList && !requested.has(requestKey(fullList)) ? fullList : undefined;
        if (!full && unknownNext) throw new Error('無法辨識運彩戰情室分頁：' + unknownNext);
        if (future && !foundFullList && fullList) {
          foundFullList = true;
          pendingFullList = fullList;
        }
        path = full ?? next;
        preferFullList = false;
        if (!path && pendingFullList) {
          if (!requested.has(requestKey(pendingFullList))) path = pendingFullList;
          pendingFullList = undefined;
        }
      }
      bySport.set(sport,events);
    } catch (error) {
      if (!(error instanceof SourceBlocked)) throw error;
      await onBlock(sport,error);
    }
  }

  const rows = [];
  for (const [sport,events] of bySport) {
    const sportRows = [];
    try {
      for (const row of events.values()) {
        if (!row || Date.parse(row.start) <= Date.now()) continue;
        const {html,capturedAt} = await get(new URL(row.path,SCOREBOARD).href);
        if (!html.includes('data-event-detail="' + row.path + '"')) throw new Error('運彩戰情室詳情與清單的賽事不符：' + row.code);
        if (Date.parse(row.start) > Date.parse(capturedAt)) sportRows.push({...row,capturedAt,odds:parseTaiwanMarket(html,row.code)});
      }
      rows.push(...sportRows);
    } catch (error) {
      if (!(error instanceof SourceBlocked)) throw error;
      await onBlock(sport,error);
    }
  }
  return {rows,requests};
}

async function withLock(path,work) {
  let fd;
  try { fd = openSync(path,'wx'); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('已有一輪盤口作業持有檔案鎖：' + path);
    throw error;
  }
  try {
    const previous = Number(await read(path + '.finished'));
    if (previous) await delay(Math.max(0, previous + interval - Date.now()));
    return await work();
  } finally {
    try { await writeFile(path + '.finished',String(Date.now())); }
    finally { closeSync(fd); unlinkSync(path); }
  }
}

async function fixtures(dataDir,date,season) {
  const readJson = async file => JSON.parse(await read(join(dataDir,file)) ?? 'null');
  const snapshots = await Promise.all([
    readJson('today.json'),readJson('daily/' + shift(date,-1) + '.json'),
    readJson('daily/' + date + '.json'),readJson('football-preview/' + date + '.json'),
    readJson('nba-tipoff/' + season + '.json')
  ]);
  const games = new Map();
  for (const source of snapshots.slice(0,-1)) {
    for (const {id:league,games:rows} of source?.leagues ?? []) {
      for (const game of rows) {
        if (!/^\d+$/.test(game.espnId) || !Number.isFinite(Date.parse(game.start)) || day(game.start) !== date) continue;
        const key = league + '/' + game.espnId;
        if (!games.has(key)) games.set(key,{...game,league,start:new Date(game.start).toISOString()});
      }
    }
  }
  for (const [espnId,{start,teams}] of Object.entries(snapshots.at(-1)?.games ?? {})) {
    if (!Array.isArray(teams) || teams.length !== 2 || !Number.isFinite(Date.parse(start)) ||
        day(start) !== date || games.has('nba/' + espnId)) continue;
    const [away,home] = teams.map(key => ({key}));
    games.set('nba/' + espnId,{league:'nba',espnId,start:new Date(start).toISOString(),away,home});
  }
  return [...games.values()];
}

export function pairLotteryGame(row,schedule,league,capturedAt) {
  const fixtures = schedule.filter(game => game.league === league && game.status !== 'postponed' && game.start > capturedAt);
  const near = fixtures.filter(game => Math.abs(Date.parse(game.start)-Date.parse(row.start)) <= 15*60000);
  const orientation = game => matchOdds(game,[{...row,start:game.start}],league,'taiwan')?.reversed;
  const candidates = near.filter(game => orientation(game) === false);
  if (candidates.length === 1) return {game:candidates[0]};
  if (candidates.length > 1) return {reason:'有多筆 ESPN 賽程符合'};
  if (!fixtures.length) return {reason:'ESPN 無同聯賽的可配對賽程'};
  if (!taiwanTeamsMapped({...row,league})) return {reason:'站方隊名無唯一的 ESPN 隊伍對應'};
  if (near.some(game => orientation(game) === true)) return {reason:'ESPN 與站方主客相反'};
  if (fixtures.some(game => orientation(game) === false)) return {reason:'ESPN 與站方開賽時間相差超過 15 分鐘'};
  return {reason:'ESPN 同聯賽找不到同主客的場次'};
}

function pair(row,schedule,league,capturedAt) {
  const {game} = pairLotteryGame(row,schedule,league,capturedAt);
  if (!game) throw new Error('ESPN 賽程無唯一的主客與開賽時間配對：' + (row.eventCode ?? row.odds.code));
  return game;
}

function footballSnapshot(row,game,capturedAt,markets,scoreboard) {
  return {
    eventId:String(game.espnId),kickoffUTC:new Date(row.start).toISOString(),lotteryEventId:row.odds.code,
    matchedHomeId:game.home.id,matchedAwayId:game.away.id,
    officialTeams:{home:row.home,away:row.away},capturedAt,markets,
    source:scoreboard ? SCOREBOARD : LOTTERY,sourcePage:scoreboard ? SCOREBOARD + row.path : LOTTERY
  };
}

async function storeSnapshots(dataDir,oddsFile,nbaRows,footballRows,io,decisions) {
  let footballOdds;
  if (footballRows.size) {
    footballOdds = await loadOddsSnapshots(oddsFile);
    for (const [id,row] of footballRows) {
      const prior = footballOdds[id];
      const priorTime = Date.parse(prior?.capturedAt);
      const rowTime = Date.parse(row.capturedAt);
      const preserve = prior?.source === LOTTERY && row.source === SCOREBOARD ||
        prior?.source === SCOREBOARD && row.source === LOTTERY && !(rowTime > priorTime) ||
        prior?.source === row.source && priorTime > rowTime;
      if (!preserve && prior?.source === row.source && prior.capturedAt === row.capturedAt && !isDeepStrictEqual(prior,row))
        throw new Error('同一擷取時間的足球盤口互相衝突：' + id);
      const action = preserve || isDeepStrictEqual(prior,row) ? 'preserved' : prior ? 'updated' : 'added';
      if (!preserve) footballOdds[id] = row;
      decisions?.football.set(id,{
        action, observedAt:row.capturedAt, previousAt:prior?.capturedAt ?? null, previousSource:prior?.source ?? null,
        freshness:freshness(row.capturedAt,prior && (prior.capturedAt ?? null)), pageSnapshot:footballOdds[id]
      });
    }
  }
  const files = [];
  for (const [season,rows] of Map.groupBy(nbaRows,row => footballSeason(row.start))) {
    const onArchive = decisions && ((before,after) => decisions.nba.set(season,{before,after}));
    await storeLineObservations(dataDir,season,rows,io,onArchive);
    files.push(join(dataDir,'nba-line-snapshots',season + '.json'),join(dataDir,'nba-line-snapshots',season + '-totals.json'));
  }
  if (footballOdds) {
    const contents = json(footballOdds);
    if (await io.readText(oddsFile) !== contents) await io.writeText(oddsFile,contents);
    files.push(oddsFile);
  }
  return files;
}

async function storeHockeyScoreboard(dataDir,hockey,matched,unmatched,io) {
  const files = [];
  let count = 0;
  if (!matched.length) return {files,count};
  for (const [date,rows] of Map.groupBy(matched,({row}) => row.date)) {
    const file = hockeyScoreboardFile(dataDir,date);
    const previous = await io.readJson(file);
    const games = new Map((previous?.games ?? []).map(game => [game.id,game]));
    for (const {row,game,market} of rows) {
      const teams = [game.away.key,game.home.key];
      const saved = [...games.values()].filter(saved => matchesHockeyScoreboard(saved,{start:game.start,teams}));
      const old = game.hockey?.taiwan;
      if (saved.length > 1 || [old,saved[0]?.taiwan].some(value => value?.code &&
          value.availability !== 'recorded' && value.code !== market.code)) {
        unmatched.push({code:row.code,league:'nhl',start:row.start,reason:'運彩編號或場次與既有盤口有衝突'});
        continue;
      }
      const prior = mergeHockeyLottery(old,saved[0]?.taiwan);
      const taiwan = mergeHockeyLottery(prior,market);
      if (saved[0]) games.delete(saved[0].id);
      games.set(game.id,{id:game.id,start:game.start,teams,taiwan});
      game.hockey = {...game.hockey,taiwan};
      count++;
    }
    const snapshot = {schema:1,date,games:[...games.values()]};
    if (!isDeepStrictEqual(snapshot,previous) && snapshot.games.length) {
      await io.writeText(file,json(snapshot));
      files.push(file);
    }
  }
  const file = join(dataDir,'hockey.json');
  if (!isDeepStrictEqual(hockey,await io.readJson(file))) {
    await io.writeText(file,json(hockey));
    files.push(file);
  }
  if (count) files.push(...await syncHockeyV2Lottery(dataDir,io));
  return {files,count};
}

async function priorTaiwan(dataDir,io,game) {
  const season = footballSeason(game.start);
  const history = await io.readJson(join(dataDir,'odds-history',game.league + '-' + season + '.json'));
  return findOddsHistory(history?.games ?? [],game)?.taiwan;
}

async function nbaDecision(dataDir,io,{event,game,observations},archives) {
  const season = footballSeason(game.start);
  const {before,after} = archives.get(season);
  const fixture = game.espnId + '/' + game.start;
  const prior = before.games[fixture]?.markets;
  const saved = after.games[fixture].markets;
  const archived = await priorTaiwan(dataDir,io,game);
  const scoreboard = Object.keys(prior ?? {}).some(key => key.startsWith('taiwan/taiwan-scoreboard/'));
  const comparisons = observations.map(({market,observedAt}) => {
    const officialKey = 'taiwan/taiwan-official/' + market;
    const officialAt = prior?.[officialKey]?.at(-1)?.lastObservedAt;
    const scoreboardAt = prior?.['taiwan/taiwan-scoreboard/' + market]?.at(-1)?.lastObservedAt;
    const historyAt = archived?.capturedAt ?? (archived ? null : undefined);
    const current = saved[officialKey].at(-1);
    return {market, officialAt:officialAt ?? null, scoreboardAt:scoreboardAt ?? null, historyAt:historyAt ?? null,
      freshness:{official:freshness(observedAt,officialAt),scoreboard:freshness(observedAt,scoreboardAt),
        history:freshness(observedAt,historyAt)},
      latestChanged:!isDeepStrictEqual(current,prior?.[officialKey]?.at(-1)),
      archiveChanged:!isDeepStrictEqual(saved[officialKey],prior?.[officialKey])};
  });
  const officialChanged = comparisons.some(row => row.latestChanged);
  return {
    action:officialChanged ? (Object.keys(prior ?? {}).some(key => key.startsWith('taiwan/')) || archived ? 'updated' : 'added') : 'preserved',
    observedAt:event.observedAt, scoreboardPreserved:scoreboard, historyPreserved:!!archived,
    backfilled:comparisons.some(row => row.archiveChanged && !row.latestChanged),
    comparisons, pageMarket:capturedNbaMarket(after,game,Math.min(Date.now(),Date.parse(game.start) - 1))
  };
}

async function footballDecision(dataDir,io,game,decision) {
  const archived = await priorTaiwan(dataDir,io,game);
  const scoreboard = decision.previousSource === SCOREBOARD;
  return {...decision,scoreboardPreserved:scoreboard && decision.action === 'preserved',
    scoreboardReplaced:scoreboard && decision.action === 'updated',historyPreserved:!!archived,
    historyAt:archived?.capturedAt ?? null,
    historyFreshness:freshness(decision.observedAt,archived && (archived.capturedAt ?? null))};
}

function dateReport(byDate,date) {
  return byDate[date] ??= {captured:0,rawStored:0,matched:0,added:0,updated:0,preserved:0,
    scoreboardPreserved:0,scoreboardReplaced:0,historyPreserved:0};
}

function sportReport(sports,sport) {
  return sports[sport] ??= {captured:0,rawStored:0,byDate:{},writtenTo:{},matched:[],unmatched:[],raw:[],rawOnlyCount:0};
}

function reportMatch(report,event,match) {
  report.matched.push({idfoevent:event.idfoevent,listcode:event.listcode,date:event.date,...match});
  const daily = dateReport(report.byDate,event.date);
  daily.matched++;
  countDecision(daily,match);
}

function countDecision(daily,decision) {
  if (decision.action) daily[decision.action]++;
  for (const key of ['scoreboardPreserved','scoreboardReplaced','historyPreserved']) {
    if (decision[key]) daily[key]++;
  }
}

async function matchRawPages({dataDir,dates,raw,sports,io,getSchedule,nflUpdates,nflHistory,now}) {
  const [hockey,fixtures] = sports.HKY ? await Promise.all([
    loadHockeyLottery(dataDir,dates,now,undefined,io),io.readJson(join(dataDir,'hockey.json'))
  ]) : [];
  const nhl = (fixtures?.games ?? []).filter(game =>
    Number.isFinite(Date.parse(game.start)) && dates.includes(day(game.start))).flatMap(game => {
    const market = hockeyLotteryMarket(hockey,{...game,teams:[game.away.key,game.home.key]},'nhl',hockeyTeamKey);
    if (!market) return [];
    const [id] = hockey.get(day(game.start) + '/' + market.code).keys();
    return [{id, date:day(game.start), gameId:game.id, market}];
  });
  for (const event of raw) {
    const {idfosporttype:sport,idfoevent,listcode,date} = event;
    const report = sports[sport];
    if (sport === 'HKY') {
      const candidates = nhl.filter(row => row.date === date && row.id === idfoevent);
      if (candidates.length !== 1) continue;
      reportMatch(report,event,{league:'nhl',gameId:candidates[0].gameId,pageMarket:candidates[0].market});
      report.rawOnlyCount--;
    } else if (sport === 'UFB') {
      if (lotteryLeague(event.tournamentname) !== 'nfl' || event.idfoeventtype !== 'MATCH' ||
          !Number.isFinite(Date.parse(event.tsstart))) continue;
      const season = footballSeason(event.tsstart);
      const {before,after} = nflHistory.get(season) ?? {before:[],after:[]};
      const isEvent = row => row.id === idfoevent && row.taiwan?.code === listcode?.trim() && day(row.start) === date;
      const fromHistory = before.filter(isEvent);
      const schedule = (await getSchedule(date,event.tsstart)).filter(game => game.league === 'nfl');
      const current = after.filter(isEvent);
      const local = schedule.flatMap(game => {
        const market = nflTaiwanOdds(after,game);
        return market && current.some(row => row.taiwan.code === market.code) ? [{game,market}] : [];
      });
      if (local.length > 1 || !local.length && fromHistory.length !== 1) continue;
      const decision = nflUpdates.find(row => row.idfoevent === idfoevent && row.date === date);
      const game = local[0]?.game;
      const fixture = current[0];
      if (!fixture) continue;
      const pageMarket = local[0]?.market ?? nflTaiwanOdds(after,{
        start:fixture.start,away:{name:fixture.away},home:{name:fixture.home}
      });
      if (!pageMarket) continue;
      reportMatch(report,event,{league:'nfl',...(game && {espnId:String(game.espnId)}),
        matchedBy:game ? 'pageSchedule' : 'existingHistory',action:decision?.action ?? 'preserved',pageMarket});
      report.rawOnlyCount--;
    }
  }
}

async function importBrowserCapture({date,capturedAt,games,via,incomplete,diagnostics,listDates},dataDir,oddsFile,io,now) {
  const raw = [], nbaRows = [], footballRows = new Map(), matched = [];
  const schedule = new Map(), sports = {};
  async function getSchedule(date,start) {
    if (!schedule.has(date)) schedule.set(date,await fixtures(dataDir,date,footballSeason(start)));
    return schedule.get(date);
  }
  const dates = [...new Set([date,...listDates,...games.map(game => game.date)])].sort();
  const reportWrite = (report,file) => { report.writtenTo[file] = (report.writtenTo[file] ?? 0) + 1; };
  function keepRaw(event,report,reason) {
    raw.push(event);
    reportWrite(report,lotteryRawFile(dataDir,event.date));
    if (reason) report.unmatched.push({idfoevent:event.idfoevent,listcode:event.listcode,date:event.date,reason});
    else report.rawOnlyCount++;
  }
  for (const event of games) {
    const sport = event.idfosporttype;
    const report = sportReport(sports,sport);
    report.captured++;
    dateReport(report.byDate,event.date).captured++;
    const capturedAt = event.observedAt;
    const nba = sport === 'BKB' && lotteryLeague(event.tournamentname) === 'nba' && event.idfoeventtype === 'MATCH';
    const league = nba ? 'nba' : sport === 'FBL' ? officialFootballLeague(officialFootballTournament(event)) : null;
    if (!league) {
      keepRaw(event,report);
      continue;
    }
    if (!(Date.parse(event.tsstart) > Date.parse(capturedAt))) {
      keepRaw(event,report,'已開賽或開賽時間無效');
      continue;
    }
    const observations = nba ? taiwanObservations([event],event.date,capturedAt) : [];
    const row = nba ? observations[0] : parseOfficialFootball({data:[event]})[0];
    const markets = !nba && row ? snapshotMarkets(row.odds,event.markets,row) : [];
    if (!row || !nba && !markets.length) {
      keepRaw(event,report,'缺少可匯入的賽前主盤');
      continue;
    }
    const {game,reason} = pairLotteryGame(row,await getSchedule(event.date,event.tsstart),league,capturedAt);
    if (!game) {
      keepRaw(event,report,reason);
      continue;
    }
    matched.push({event,report,nba,game,row,markets,observations});
  }
  const unique = [];
  for (const entries of Map.groupBy(matched,({nba,game}) => (nba ? 'nba/' : 'football/') + game.espnId).values()) {
    if (entries.length > 1) {
      for (const {event,report} of entries) keepRaw(event,report,'多筆運彩賽事對應同一筆 ESPN 賽程');
      continue;
    }
    const [{event,nba,game,row,report,observations,markets}] = entries;
    const id = String(game.espnId);
    unique.push(entries[0]);
    if (nba) {
      nbaRows.push(...observations.map(quote => ({...quote,id,start:game.start,away:game.away.key,home:game.home.key})));
      const season = footballSeason(game.start);
      reportWrite(report,join(dataDir,'nba-line-snapshots',season + '.json'));
      reportWrite(report,join(dataDir,'nba-line-snapshots',season + '-totals.json'));
    } else {
      footballRows.set(id,footballSnapshot(row,game,event.observedAt,markets,false));
      reportWrite(report,oddsFile);
    }
  }
  const decisions = {nba:new Map(),football:new Map()};
  const files = await storeSnapshots(dataDir,oddsFile,nbaRows,footballRows,io,decisions);
  for (const entry of unique) {
    const {event,report,nba,game} = entry;
    const id = String(game.espnId);
    const decision = nba ? await nbaDecision(dataDir,io,entry,decisions.nba) :
      await footballDecision(dataDir,io,game,decisions.football.get(id));
    reportMatch(report,event,{espnId:id,league:game.league,...decision});
  }
  files.push(...await storeRawLotteryGames(dataDir,raw,io,(event,decision) => {
    const report = sports[event.idfosporttype];
    report.raw.push({idfoevent:event.idfoevent,listcode:event.listcode,date:event.date,
      tournament:event.tournamentname?.trim(),tournamentId:event.idfotournament ?? null,...decision});
    if (decision.action !== 'preserved' || decision.firstObservedAtChanged) {
      report.rawStored++;
      dateReport(report.byDate,event.date).rawStored++;
    }
  }));
  const nflDates = new Set(raw.filter(event => event.idfosporttype === 'UFB').map(event => event.date));
  const nflUpdates = [];
  const historyPath = season => join(dataDir,'odds-history','nfl-' + season + '.json');
  const nflHistory = new Map();
  for (const season of new Set([...nflDates].map(date => footballSeason(date + 'T12:00:00+08:00')))) {
    nflHistory.set(season,{before:(await io.readJson(historyPath(season)))?.games ?? []});
  }
  files.push(...await importNflRawOdds(dataDir,[...nflDates].map(date => lotteryRawFile(dataDir,date)),io,decision => {
    const {game,...update} = decision;
    nflUpdates.push({date:day(game.start),idfoevent:game.id,listcode:game.taiwan.code,start:game.start,
      away:game.away,home:game.home,...update});
  }));
  for (const [season,history] of nflHistory) history.after = (await io.readJson(historyPath(season)))?.games ?? [];
  if (sports.HKY || sports.UFB) await matchRawPages({dataDir,dates,raw,sports,io,getSchedule,nflUpdates,nflHistory,now});

  const byDate = Object.fromEntries(dates.map(date => [date,Object.fromEntries(
    [...new Set(['FBL','BKB','HKY','UFB',...Object.keys(sports)])].map(sport => [
      sport,sports[sport]?.byDate[date] ?? dateReport({},date)
    ]))]));
  for (const report of Object.values(sports)) {
    report.matchedCount = report.matched.length;
    report.unmatchedCount = report.unmatched.length;
  }
  const nfl = Object.fromEntries(dates.map(date => [date,{
    added:nflUpdates.filter(row => row.date === date && row.action === 'added').length,
    updated:nflUpdates.filter(row => row.date === date && row.action === 'updated').length,
    preserved:nflUpdates.filter(row => row.date === date && row.action === 'preserved').length
  }]));
  return {date,capturedAt,via,sports,byDate,nfl,nflUpdates,files,incomplete,...(diagnostics && {diagnostics})};
}

async function lotteryState(dataDir,oddsFile,io,schedule,sports) {
  const cache = new Map();
  const load = async file => {
    if (!cache.has(file)) cache.set(file,await io.readJson(file));
    return cache.get(file);
  };
  const state = new Map();
  for (const game of schedule) {
    const sport = game.league === 'nba' ? 'nba' : Object.hasOwn(leagueIds,game.league) ? 'football' : undefined;
    if (!sport || !sports.includes(sport)) continue;
    const id = String(game.espnId), season = footballSeason(game.start);
    let stored;
    if (sport === 'nba') {
      const markets = (await load(join(dataDir,'nba-line-snapshots',season + '.json')))?.games?.[id + '/' + game.start]?.markets;
      const taiwan = Object.entries(markets ?? {}).filter(([key,rows]) => key.startsWith('taiwan/') && rows?.length);
      if (taiwan.length) stored = Object.fromEntries(taiwan);
    } else {
      const snapshot = (await load(oddsFile))?.[id];
      if (snapshot?.markets?.length) stored = snapshot;
    }
    const history = (await load(join(dataDir,'odds-history',game.league + '-' + season + '.json')))?.games ?? [];
    const archived = history.find(row => String(row.id) === id &&
      (!row.start || Math.abs(Date.parse(row.start) - Date.parse(game.start)) <= 3 * 3600000))?.taiwan;
    const lines = (await load(join(dataDir,sport === 'nba' ? 'nba-lines' : 'football-lines',season + '.json')))?.games ?? [];
    const line = lines.find(row => String(row.id) === id &&
      (!row.start || Math.abs(Date.parse(row.start) - Date.parse(game.start)) <= 3 * 3600000) &&
      (row.spread != null || row.total != null));
    const hasMarket = market => market && (market.spread != null || market.total != null ||
      market.moneyline || market.close?.spread != null || market.close?.total != null || market.close?.moneyline ||
      market.open?.spread != null || market.open?.total != null || market.open?.moneyline);
    state.set(game.league + '/' + id,{
      sport,game,stored,exists:!!(stored || hasMarket(archived) || line || hasMarket(game.odds?.taiwan))
    });
  }
  return state;
}

function lotterySummary(before,after,dates,sports,blockedSports,unmatched,dryRun) {
  const byDate = {}, messages = [];
  for (const date of dates) {
    byDate[date] = {};
    for (const sport of sports.filter(sport => sport === 'nba' || sport === 'football')) {
      const rows = [...before].filter(([,row]) => row.sport === sport && day(row.game.start) === date);
      const item = {scheduled:rows.length,existing:0,added:0,updated:0,preserved:0,finished:0,missing:[]};
      for (const [key,prior] of rows) {
        const current = after.get(key);
        if (prior.exists) item.existing++;
        if (Date.parse(prior.game.start) <= Date.now()) item.finished++;
        if (!prior.exists && current?.exists) item.added++;
        else if (prior.exists && !isDeepStrictEqual(prior.stored,current?.stored)) item.updated++;
        else if (prior.exists) item.preserved++;
        if (!current?.exists && !['postponed','canceled','cancelled'].includes(prior.game.status)) {
          const name = team => team.name ?? team.sourceName ?? team.key;
          item.missing.push({id:String(prior.game.espnId),league:prior.game.league,start:prior.game.start,
            away:name(prior.game.away),home:name(prior.game.home)});
        }
      }
      const unmatch = unmatched.filter(row => (row.league === 'nba') === (sport === 'nba') && row.league !== 'nhl' &&
        Object.hasOwn(leagueIds,row.league) && Number.isFinite(Date.parse(row.start)) && day(row.start) === date);
      if (blockedSports[sport]) item.status = 'blocked';
      else if (unmatch.length) item.status = 'unmatched';
      else if (item.added || item.updated) item.status = item.missing.length ? 'partial' : 'updated';
      else if (!rows.length) item.status = 'no_games';
      else if (item.missing.length) item.status = 'missing';
      else item.status = 'existing';
      const labels = {
        blocked:'來源擋下請求',unmatched:'有比賽配對失敗',partial:'部分比賽仍缺盤口',updated:'已取得盤口',
        no_games:'ESPN 當日沒有收錄比賽',missing:'仍有比賽沒有運彩盤口，請確認來源是否已開盤或未讀到盤口',
        existing:'沒有新資料，保留已有盤口'
      };
      item.message = (dryRun ? '試跑（未寫入）' : '') + date + ' ' + (sport === 'nba' ? 'NBA' : '足球') +
        '：已有 ' + item.existing + ' 場、' + (dryRun ? '預計新增 ' : '新寫入 ') + item.added + ' 場、' +
        (dryRun ? '預計更新 ' : '更新 ') + item.updated + ' 場、保留 ' + item.preserved + ' 場、缺少 ' + item.missing.length +
        ' 場；' + labels[item.status] +
        (rows.length && item.finished === rows.length ? '（全部比賽已開始或已結束）' : '');
      byDate[date][sport] = item;
      messages.push(item.message);
    }
  }
  return {byDate,messages};
}

export async function captureLotteryLines({date,sports,dataDir,oddsFile,lock,fetcher=fetch,input,source='official',maxRequests,days=1,
    maxAgeMinutes=30,commit=false,dryRun=false}) {
  const offline = input !== undefined;
  if (dryRun && commit) throw new Error('--dry-run 與 --commit 互斥');
  if (dryRun && !offline && source !== 'scoreboard') throw new Error('--dry-run 需要 --input');
  if (offline && (!input || typeof input !== 'object' || Array.isArray(input))) throw new Error('匯入檔必須是 JSON 物件');
  if (offline && input.schema !== undefined && ![1,2,3].includes(input.schema)) throw new Error('匯入檔 schema 不支援');
  const browser = [2,3].includes(input?.schema);
  const age = Number(maxAgeMinutes);
  if (!Number.isFinite(age) || age <= 0) throw new Error('--max-age-minutes 必須大於 0');
  if (offline && !browser) {
    sports ??= Object.keys(sportCode).filter(sport => Object.hasOwn(input,sport));
    if (date === undefined) {
      const time = Date.parse(input[sports[0]]?.capturedAt);
      if (Number.isFinite(time)) date = day(time);
    }
  }
  const scoreboard = source === 'scoreboard';
  if (!['official','scoreboard'].includes(source) || scoreboard && offline) throw new Error('請選擇 --source official、--source scoreboard 或 --input');
  if (scoreboard) date ??= day(Date.now());
  if (!browser && !validDate(date)) throw new Error('請指定有效的台北日期 YYYY-MM-DD');
  if (!browser && (!sports?.length || new Set(sports).size !== sports.length ||
      sports.some(sport => !Object.hasOwn(scoreboard ? scoreboardSports : sportCode,sport))))
    throw new Error('請以 --sports ' + (scoreboard ? 'nba,football,nhl' : 'nba,football') + ' 指定運動');
  if (![1,2].includes(Number(days)) || !scoreboard && Number(days) !== 1)
    throw new Error('--days 2 只適用於戰情室，可抓取指定台北日期及次日');
  const dates = scoreboard && Number(days) === 2 ? [date,shift(date,1)] : [date];
  if (maxRequests !== undefined && (!scoreboard || !/^\d+$/.test(maxRequests) || Number(maxRequests) < 1 || Number(maxRequests) > requestLimit))
    throw new Error('--max-requests 只適用於戰情室，必須介於 1 至 ' + requestLimit);
  const work = async () => {
    const io = planLotteryFiles(dryRun);
    if (browser) {
      const now = Date.now();
      const capture = readBrowserCapture(input,age,now);
      if (commit) prepareMain();
      const result = await importBrowserCapture(capture,dataDir,oddsFile,io,now);
      const changedFiles = await io.flush();
      if (commit) publishMain(result.files,capture.date);
      return {...result,dryRun,changedFiles};
    }
    const blockedFile = lock + '.blocked';
    const blocked = offline ? [] : (await read(blockedFile) ?? '').split('\n').filter(line => line.trim());
    if (!scoreboard && blocked.some(line => !line.startsWith('scoreboard:')))
      throw new Error('這個來源曾擋下請求。已暫停連線，可用 --input 匯入保存的公開回應');
    const recordBlock = async (error,sport) => {
      blocked.push((sport ? 'scoreboard:' + sport + ': ' : '') + error.message);
      await writeFile(blockedFile,[...blocked,''].join('\n'));
    };
    if (commit) prepareMain();
    const schedule = (await Promise.all(dates.map(date => fixtures(dataDir,date,footballSeason(date + 'T12:00:00+08:00'))))).flat();
    const nbaRows = [], footballRows = new Map();
    const counts = {}, captured = {}, unmatched = [];
    const blockedSports = {};
    let hockey, hockeyMatches = [];
    let requests;

    function saveFootball(row,game,capturedAt,markets) {
      const eventId = String(game.espnId);
      if (footballRows.has(eventId)) throw new Error('足球快照有重複賽事：' + eventId);
      footballRows.set(eventId,footballSnapshot(row,game,capturedAt,markets,scoreboard));
    }

    if (scoreboard) {
      for (const sport of sports) {
        if (blocked.some(line => line.startsWith('scoreboard:' + sport + ':') ||
            sport !== 'nhl' && line.startsWith('scoreboard: '))) blockedSports[sport] = '曾擋下請求，已暫停連線';
      }
      const active = sports.filter(sport => !Object.hasOwn(blockedSports,sport));
      if (!active.length) throw new Error('運彩戰情室已暫停連線：' + sports.join('、'));
      const result = await fetchScoreboard({fetcher,sports:active,dates,maxRequests:Number(maxRequests ?? requestLimit),
        async onBlock(sport,error) {
          blockedSports[sport] = error.message;
          await recordBlock(error,sport);
        }
      });
      if (active.every(sport => blockedSports[sport])) throw new Error(Object.values(blockedSports).join('；'));
      requests = result.requests;
      if (result.rows.some(row => row.league === 'nhl')) hockey = await io.readJson(join(dataDir,'hockey.json'));
      const codes = Map.groupBy(result.rows.filter(row => row.league === 'nhl'),row => row.date + '/' + row.code);
      for (const row of result.rows) {
        const {game,reason} = row.league !== 'nhl' ? pairLotteryGame(row,schedule,row.league,row.capturedAt) :
          codes.get(row.date + '/' + row.code).length === 1 ? pairScoreboardHockey(row,hockey?.games ?? []) :
            {reason:'同日運彩賽事編號重複'};
        if (!game) {
          unmatched.push({code:row.code,league:row.league,away:row.away,home:row.home,start:row.start,reason});
        } else if (row.league === 'nhl') {
          const market = scoreboardHockeyMarket(row);
          if (market) hockeyMatches.push({row,game,market});
        } else if (row.odds && row.league === 'nba') {
          nbaRows.push(...observedMarkets(game,row.odds,'taiwan','taiwan-scoreboard',row.capturedAt));
        } else if (row.odds) {
          const markets = snapshotMarkets(row.odds);
          if (markets.length) saveFootball(row,game,row.capturedAt,markets);
        }
      }
      const nhlRows = [];
      for (const matches of Map.groupBy(hockeyMatches,({game}) => game.id).values()) {
        if (matches.length === 1) nhlRows.push(matches[0]);
        else for (const {row} of matches) unmatched.push({code:row.code,league:'nhl',start:row.start,reason:'多筆運彩賽事對應同一筆 NHL 賽程'});
      }
      for (const sport of sports) counts[sport] = sport === 'nba' ? new Set(nbaRows.map(row => row.id)).size :
        sport === 'football' ? footballRows.size : nhlRows.length;
      hockeyMatches = nhlRows;
    } else {
      for (const sport of sports) {
        let parsed;
        try {
          const entry = offline ? input[sport] : await fetchOfficial(fetcher,sport,date);
          if (!entry) throw new Error('匯入檔缺少 ' + sport + ' 的回應');
          parsed = parseResponse(entry,Date.now());
          if (offline) captureTime(entry.capturedAt,age,Date.now());
        } catch (error) {
          if (!offline && error instanceof SourceBlocked) await recordBlock(error);
          throw error;
        }
        const {data,capturedAt} = parsed;
        captured[sport] = data.data.filter(row => row?.idfoevent && row.idfoevent !== '_TOKEN_').length;
        if (sport === 'nba') {
          const rows = taiwanObservations(data.data,date,capturedAt);
          for (const row of rows) {
            const game = pair(row,schedule,'nba',capturedAt);
            nbaRows.push({...row,id:String(game.espnId),start:game.start,away:game.away.key,home:game.home.key});
          }
          counts.nba = new Set(nbaRows.map(row => row.id)).size;
        } else {
          for (const row of parseOfficialFootball(data)) {
            if (day(row.start) !== date || Date.parse(row.start) <= Date.parse(capturedAt)) continue;
            const markets = snapshotMarkets(row.odds);
            if (!markets.length) continue;
            const game = pair(row,schedule,row.league,capturedAt);
            saveFootball(row,game,capturedAt,markets);
          }
          counts.football = footballRows.size;
        }
        if (!offline && sport !== sports.at(-1)) await delay(interval);
      }
    }

    const before = await lotteryState(dataDir,oddsFile,io,schedule,sports);
    if (!dryRun && !Object.keys(blockedSports).length && Object.values(counts).every(count => count === 0)) {
      const summary = lotterySummary(before,before,dates,sports,blockedSports,unmatched,false);
      const items = Object.values(summary.byDate).flatMap(sports => Object.values(sports));
      const existing = items.reduce((sum,item) => sum + item.existing,0);
      const missing = items.reduce((sum,item) => sum + item.missing.length,0);
      if (existing && !missing && !unmatched.length && !sports.includes('nhl')) {
        return {date,games:counts,files:[],status:'existing',...(scoreboard ? {dates,requests,unmatched,blockedSports} : {}),summary};
      }
      throw new Error('指定台北日期沒有可保存的賽前盤口' +
        (scoreboard ? '（' + requests + ' 筆請求）' + (unmatched.length ? '；配對失敗：' + JSON.stringify(unmatched) : '') : '') +
        (summary.messages.length ? '；' + summary.messages.join('；') : '') +
        (missing ? '；缺少：' + JSON.stringify(items.flatMap(item => item.missing)) : ''));
    }
    const onlineDryRun = dryRun && scoreboard;
    const decisions = dryRun && !onlineDryRun ? {nba:new Map(),football:new Map()} : null;
    const files = await storeSnapshots(dataDir,oddsFile,nbaRows,footballRows,io,decisions);
    const hockeyStored = await storeHockeyScoreboard(dataDir,hockey,hockeyMatches,unmatched,io);
    if (Object.hasOwn(counts,'nhl')) counts.nhl = hockeyStored.count;
    files.push(...hockeyStored.files);
    const after = await lotteryState(dataDir,oddsFile,io,schedule,sports);
    const summary = lotterySummary(before,after,dates,sports,blockedSports,unmatched,dryRun);
    const changedFiles = await io.flush();
    if (commit) publishMain(files,date);
    const incomplete = offline && input.stopped ? String(input.stopped) : null;
    const report = {date,games:counts,files,...(scoreboard ? {dates,requests,unmatched,blockedSports} : {}),
      ...(sports.some(sport => sport !== 'nhl') ? {summary} : {}),...(incomplete ? {incomplete} : {})};
    if (onlineDryRun) return {...report,dryRun:true,changedFiles};
    if (!dryRun) return report;
    const byDate = {[date]:{}};
    for (const sport of sports) {
      const daily = byDate[date][sportCode[sport]] = dateReport({},date);
      daily.captured = captured[sport] ?? 0;
      daily.matched = counts[sport] ?? 0;
      const rows = sport === 'nba' ? [...Map.groupBy(nbaRows,row => row.id).values()] : [...footballRows.values()];
      for (const row of rows) {
        const decision = sport === 'nba' ? await nbaDecision(dataDir,io,{
          event:row[0],game:schedule.find(game => String(game.espnId) === row[0].id),observations:row
        },decisions.nba) : await footballDecision(dataDir,io,
          schedule.find(game => String(game.espnId) === String(row.eventId)),decisions.football.get(String(row.eventId)));
        countDecision(daily,decision);
      }
    }
    return {...report,dryRun,byDate,changedFiles};
  };
  if (dryRun && scoreboard && !lock) throw new Error('線上試跑需要檔案鎖以保留來源封鎖紀錄');
  return dryRun && !scoreboard ? work() : withLock(lock,work);
}

function git(args) {
  return execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','inherit']}).trim();
}

function prepareMain() {
  if (git(['branch','--show-current']) !== 'main' || git(['status','--porcelain','--untracked-files=no']))
    throw new Error('--commit 需要 main 分支與乾淨的追蹤檔案');
  git(['pull','--rebase','origin','main']);
  if (git(['rev-parse','HEAD']) !== git(['rev-parse','origin/main']))
    throw new Error('本機 main 含尚未推送的提交，已停止');
}

function publishMain(files,date) {
  if (!files.length) return;
  git(['add','--',...files]);
  if (!git(['diff','--cached','--name-only','--',...files])) return;
  git(['commit','--only','-m','更新台灣運彩盤口 ' + date,'--',...files]);
  git(['pull','--rebase','origin','main']);
  git(['push','origin','HEAD:main']);
}

function printDryRun(result) {
  console.log('離線試跑　擷取時間 ' + (result.capturedAt ?? '見各來源資料') + '　實際寫入 0 個檔案');
  console.log('日期          球種  擷取  寫 raw  配對  新增  更新  保留');
  for (const [date,sports] of Object.entries(result.byDate)) {
    for (const [sport,row] of Object.entries(sports)) console.log([
      date,sport.padEnd(4),...['captured','rawStored','matched','added','updated','preserved']
        .map(key => String(row[key]).padStart(4))
    ].join('  '));
    for (const sport of ['FBL','BKB']) {
      const row = sports[sport];
      if (row?.matched) console.log(`  ${sport} 戰情室快照覆蓋 ${row.scoreboardReplaced}、保留 ${row.scoreboardPreserved}，odds-history 保留 ${row.historyPreserved}`);
    }
    if (result.nfl?.[date]) {
      const {added,updated,preserved} = result.nfl[date];
      console.log(`  NFL 歷史　新增 ${added}、更新 ${updated}、保留 ${preserved}`);
    }
  }
  console.log('raw 比各場 observedAt／lastObservedAt。NFL 比 raw lastObservedAt／歷史 capturedAt。');
  console.log('足球比匯入與現有官方或戰情室快照 capturedAt。NBA 按玩法與來源比 lastObservedAt，舊資料可補歷史。');
  if (result.diagnostics) {
    const {notification,blockedCalls,missingContent} = result.diagnostics;
    if (notification) console.log(`通知連線 ${notification.connections}（手動接上 ${notification.existing}），推送 ${notification.messages}`);
    const content = row => row.contentIds.map(({type,id}) => type + ' ' + id).join('、') || '未記錄代號';
    for (const row of blockedCalls) console.log(`  #${row.callId} ${row.kind} HTTP ${row.http}（${content(row)}）`);
    for (const row of missingContent) console.log(`  #${row.callId} HTTP ${row.http} CONTENT_NOT_FOUND（${content(row)}）`);
  }
  for (const [sport,report] of Object.entries(result.sports ?? {})) {
    for (const [date,rows] of Map.groupBy(report.raw,row => row.date)) {
      const counts = [...Map.groupBy(rows,row => row.freshness)].map(([key,items]) => key + ' ' + items.length);
      console.log(`  ${sport} ${date} raw ${counts.join('、')}`);
    }
    for (const row of report.matched.filter(row => row.action && sport !== 'UFB')) {
      const comparisons = row.comparisons?.map(item => item.market + ' ' + Object.entries(item.freshness)
        .map(([source,value]) => source + '=' + value).join(' ')).join('、');
      console.log(`  ${sport} ${row.date} ${row.listcode} ${row.action} ${comparisons ?? row.freshness}`);
    }
    for (const row of report.unmatched) console.log(`  ${sport} ${row.date} ${row.listcode} ${row.reason}`);
  }
  for (const row of result.nflUpdates ?? []) {
    console.log(`  NFL ${row.date} ${row.listcode} ${row.action}（${row.freshness}）主盤 ${row.closeChanges?.join('、') || '無變動'}，其他玩法 ${row.secondaryChanges?.join('、') || '無變動'}`);
  }
  console.log('預計變更檔案 ' + result.changedFiles.length);
  for (const file of result.changedFiles) console.log('  ' + file);
}

async function main(args) {
  const {values} = parseArgs({args,options:{
    date:{type:'string'},sports:{type:'string'},input:{type:'string'},commit:{type:'boolean'},
    source:{type:'string'},days:{type:'string'},'max-requests':{type:'string'},'max-age-minutes':{type:'string'},
    'dry-run':{type:'boolean'},json:{type:'boolean'}
  }});
  if (values['dry-run'] && values.commit) throw new Error('--dry-run 與 --commit 互斥');
  const result = await captureLotteryLines({
    date:values.date,sports:values.sports?.split(','),dataDir:join(repo,'preview/phase1/data'),
    oddsFile:join(repo,'football/official-odds-snapshots.json'),
    lock:values['dry-run'] && values.source !== 'scoreboard' ? undefined : join(git(['rev-parse','--path-format=absolute','--git-common-dir']),'lottery-lines.lock'),
    input:values.input === undefined ? undefined : JSON.parse(await readFile(resolve(values.input),'utf8')),
    source:values.source,days:values.days,maxRequests:values['max-requests'],maxAgeMinutes:values['max-age-minutes'],commit:values.commit,dryRun:values['dry-run']
  });
  if (result.incomplete) console.warn('不完整：' + result.incomplete);
  for (const [sport,reason] of Object.entries(result.blockedSports ?? {})) console.warn(sport + '：' + reason);
  if (result.dryRun && !values.json && result.byDate) printDryRun(result);
  else console.log(JSON.stringify(result,null,values.json ? 2 : undefined));
  if (!values.json) for (const message of result.summary?.messages ?? []) console.error(message);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
