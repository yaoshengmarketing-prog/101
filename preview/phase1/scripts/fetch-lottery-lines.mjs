import { execFileSync } from 'node:child_process';
import { closeSync, openSync, unlinkSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { loadOddsSnapshots, LOTTERY, SCOREBOARD, snapshotMarkets } from '../../../football/scripts/official-odds.mjs';
import { footballSeason } from './football-pregame.mjs';
import { appendLineObservations, observedMarkets, storeLineObservations, verifyLineSnapshots } from './nba-line-snapshots.mjs';
import { captureTime, lotteryRawFile, readBrowserCapture, storeRawLotteryGames, validDate } from './lottery-capture-import.mjs';
import { importNflRawOdds } from './nfl-odds.mjs';
import { matchOdds, officialFootballLeague, parseOfficialFootball, parseTaiwanList, parseTaiwanMarket, taiwanTeamsMapped } from './odds.mjs';
import { taiwanObservations } from './snapshot-nba-taiwan.mjs';
import { day, shift } from './sports.mjs';

const repo = fileURLToPath(new URL('../../..',import.meta.url));
const endpoint = new URL('/services/content/get',LOTTERY);
const sportCode = {nba:'BKB',football:'FBL'};
const scoreboardSports = {nba:'basketball',football:'football'};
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

async function fetchScoreboard({fetcher,sports,date,maxRequests}) {
  let requests = 0, nextRequestAt = 0;
  async function get(path) {
    if (requests >= maxRequests) throw new Error('運彩戰情室已達 ' + maxRequests + ' 筆請求上限，整輪停止');
    for (let remaining = nextRequestAt - performance.now(); remaining > 0; remaining = nextRequestAt - performance.now()) {
      await delay(Math.ceil(remaining));
    }
    requests++;
    const response = await fetcher(new URL(path,SCOREBOARD).href,{
      method:'GET',credentials:'omit',redirect:'manual',signal:AbortSignal.timeout(18000),headers:{Accept:'text/html'}
    });
    const status = response.status;
    const challenge = /challenge-platform|\/cdn-cgi\/challenge/i.test(response.headers.get('location') ?? '') ||
      response.headers.get('cf-mitigated')?.toLowerCase() === 'challenge';
    const blocked = () => new SourceBlocked('運彩戰情室來源已擋下請求（HTTP ' + status + ' 或驗證頁，第 ' + requests + ' 筆）');
    if ([403,429].includes(status) || challenge) {
      await response.body?.cancel().catch(() => {});
      throw blocked();
    }
    const html = await response.text();
    const title = html.match(/<title\b[^>]*>([^<]*)<\/title>/i)?.[1] ?? '';
    if (/just a moment|attention required|access denied|security check|verify|驗證|人機/i.test(title) ||
        /cf-chl-|challenge-platform|cf-turnstile|g-recaptcha|h-captcha/i.test(html)) throw blocked();
    if (status !== 200) throw new Error('運彩戰情室 HTTP ' + status + '，已停止本輪');
    nextRequestAt = performance.now() + interval;
    return {html,capturedAt:new Date().toISOString()};
  }

  const events = new Map();
  for (const sport of sports) {
    const listSport = scoreboardSports[sport];
    const seen = new Set();
    for (let path = '/events?sport=' + listSport; path;) {
      const pageUrl = new URL(path,SCOREBOARD);
      if (pageUrl.origin !== SCOREBOARD || pageUrl.pathname !== '/events' || pageUrl.searchParams.get('sport') !== listSport ||
          seen.has(pageUrl.href)) throw new Error('運彩戰情室賽前分頁連結無效，已停止本輪');
      seen.add(pageUrl.href);
      const {html} = await get(path);
      const {games,next} = parseTaiwanList(html);
      for (const row of games) {
        if (row.path.startsWith('/events/' + listSport + '/') && !row.final && day(row.start) === date) events.set(row.path,row);
      }
      path = next;
    }
  }

  const rows = [];
  for (const row of events.values()) {
    if (Date.parse(row.start) <= Date.now()) continue;
    const {html,capturedAt} = await get(row.path);
    if (!html.includes('data-event-detail="' + row.path + '"')) throw new Error('運彩戰情室詳情與清單的賽事不符：' + row.code);
    if (Date.parse(row.start) > Date.parse(capturedAt)) rows.push({...row,capturedAt,odds:parseTaiwanMarket(html,row.code)});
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
    readJson('daily/' + date + '.json'),readJson('nba-tipoff/' + season + '.json')
  ]);
  const games = new Map();
  for (const source of snapshots.slice(0,3)) {
    for (const {id:league,games:rows} of source?.leagues ?? []) {
      for (const game of rows) {
        if (!/^\d+$/.test(game.espnId) || !Number.isFinite(Date.parse(game.start)) || day(game.start) !== date) continue;
        const key = league + '/' + game.espnId;
        if (!games.has(key)) games.set(key,{...game,league,start:new Date(game.start).toISOString()});
      }
    }
  }
  for (const [espnId,{start,teams}] of Object.entries(snapshots[3]?.games ?? {})) {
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

async function storeSnapshots(dataDir,oddsFile,nbaRows,footballRows) {
  let footballOdds;
  if (footballRows.size) {
    footballOdds = await loadOddsSnapshots(oddsFile);
    for (const [id,row] of footballRows) {
      const prior = footballOdds[id];
      const priorTime = Date.parse(prior?.capturedAt);
      const rowTime = Date.parse(row.capturedAt);
      if (prior?.source === LOTTERY && row.source === SCOREBOARD) continue;
      if (prior?.source === SCOREBOARD && row.source === LOTTERY && !(rowTime > priorTime)) continue;
      if (prior?.source === row.source && priorTime > rowTime) continue;
      if (prior?.source === row.source && prior.capturedAt === row.capturedAt && !isDeepStrictEqual(prior,row))
        throw new Error('同一擷取時間的足球盤口互相衝突：' + id);
      footballOdds[id] = row;
    }
  }
  const files = [];
  for (const [season,rows] of Map.groupBy(nbaRows,row => footballSeason(row.start))) {
    const archiveFile = join(dataDir,'nba-line-snapshots',season + '.json');
    const archive = JSON.parse(await read(archiveFile) ?? 'null') ?? {schema:1,season,games:{}};
    verifyLineSnapshots(archive,season);
    verifyLineSnapshots(appendLineObservations(archive,rows),season);
    await storeLineObservations(dataDir,season,rows);
    files.push(archiveFile,join(dataDir,'nba-line-snapshots',season + '-totals.json'));
  }
  if (footballOdds) {
    const contents = json(footballOdds);
    if (await read(oddsFile) !== contents) {
      const temporary = oddsFile + '.' + process.pid + '.tmp';
      await writeFile(temporary,contents);
      await rename(temporary,oddsFile);
    }
    files.push(oddsFile);
  }
  return files;
}

async function importBrowserCapture({date,games,via,incomplete},dataDir,oddsFile) {
  const raw = [], nbaRows = [], footballRows = new Map(), matched = [];
  const schedule = new Map(), sports = {};
  const reportWrite = (report,file) => { report.writtenTo[file] = (report.writtenTo[file] ?? 0) + 1; };
  function keepRaw(event,report,reason) {
    raw.push(event);
    reportWrite(report,lotteryRawFile(dataDir,event.date));
    if (reason) report.unmatched.push({idfoevent:event.idfoevent,listcode:event.listcode,reason});
    else report.rawOnlyCount++;
  }
  for (const event of games) {
    const sport = event.idfosporttype;
    const report = sports[sport] ??= {captured:0,byDate:{},writtenTo:{},matched:[],unmatched:[],rawOnlyCount:0};
    report.captured++;
    report.byDate[event.date] = (report.byDate[event.date] ?? 0) + 1;
    const capturedAt = event.observedAt;
    const nba = sport === 'BKB' && event.tournamentname?.trim() === '美國職籃' && event.idfoeventtype === 'MATCH';
    const league = nba ? 'nba' : sport === 'FBL' ? officialFootballLeague(event) ??
      officialFootballLeague(event.markets.find(market => market.ismainline === true)) : null;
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
    const markets = !nba && row ? snapshotMarkets(row.odds) : [];
    if (!row || !nba && !markets.length) {
      keepRaw(event,report,'缺少可匯入的賽前主盤');
      continue;
    }
    if (!schedule.has(event.date)) {
      schedule.set(event.date,await fixtures(dataDir,event.date,footballSeason(event.tsstart)));
    }
    const {game,reason} = pairLotteryGame(row,schedule.get(event.date),league,capturedAt);
    if (!game) {
      keepRaw(event,report,reason);
      continue;
    }
    matched.push({event,report,nba,game,row,markets,observations});
  }
  for (const entries of Map.groupBy(matched,({nba,game}) => (nba ? 'nba/' : 'football/') + game.espnId).values()) {
    if (entries.length > 1) {
      for (const {event,report} of entries) keepRaw(event,report,'多筆運彩賽事對應同一筆 ESPN 賽程');
      continue;
    }
    const [{event,nba,game,row,report,observations,markets}] = entries;
    const id = String(game.espnId);
    report.matched.push({idfoevent:event.idfoevent,listcode:event.listcode,espnId:id,league:game.league});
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
  const files = await storeSnapshots(dataDir,oddsFile,nbaRows,footballRows);
  files.push(...await storeRawLotteryGames(dataDir,raw));
  const nflDates = new Set(raw.filter(event => event.idfosporttype === 'UFB').map(event => event.date));
  files.push(...await importNflRawOdds(dataDir,[...nflDates].map(date => lotteryRawFile(dataDir,date))));
  for (const report of Object.values(sports)) {
    report.matchedCount = report.matched.length;
    report.unmatchedCount = report.unmatched.length;
  }
  return {date,via,sports,files,incomplete};
}

export async function captureLotteryLines({date,sports,dataDir,oddsFile,lock,fetcher=fetch,input,source='official',maxRequests,
    maxAgeMinutes=30,commit=false}) {
  const offline = input !== undefined;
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
  if (!browser && !validDate(date))
    throw new Error('請指定有效的台北日期 YYYY-MM-DD');
  if (!browser && (!sports?.length || new Set(sports).size !== sports.length || sports.some(sport => !Object.hasOwn(sportCode,sport))))
    throw new Error('請以 --sports nba,football 指定運動');

  const scoreboard = source === 'scoreboard';
  if (!['official','scoreboard'].includes(source) || scoreboard && offline) throw new Error('請選擇 --source official、--source scoreboard 或 --input');
  if (maxRequests !== undefined && (!scoreboard || !/^\d+$/.test(maxRequests) || Number(maxRequests) < 1 || Number(maxRequests) > requestLimit))
    throw new Error('--max-requests 只適用於戰情室，必須介於 1 至 ' + requestLimit);
  return withLock(lock,async () => {
    if (browser) {
      const capture = readBrowserCapture(input,age,Date.now());
      if (commit) prepareMain();
      const result = await importBrowserCapture(capture,dataDir,oddsFile);
      if (commit) publishMain(result.files,capture.date);
      return result;
    }
    const blockedFile = lock + '.blocked';
    const blocked = offline ? [] : (await read(blockedFile) ?? '').split('\n').filter(line => line.trim());
    if (blocked.some(line => line.startsWith('scoreboard:') === scoreboard))
      throw new Error('這個來源曾擋下請求。已暫停連線，可用 --input 匯入保存的公開回應');
    const recordBlock = error => writeFile(blockedFile,[...blocked,(scoreboard ? 'scoreboard: ' : '') + error.message,''].join('\n'));
    if (commit) prepareMain();
    const season = footballSeason(date + 'T12:00:00+08:00');
    const schedule = await fixtures(dataDir,date,season);
    const nbaRows = [], footballRows = new Map();
    const counts = {}, unmatched = [];
    let requests;

    function saveFootball(row,game,capturedAt,markets) {
      const eventId = String(game.espnId);
      if (footballRows.has(eventId)) throw new Error('足球快照有重複賽事：' + eventId);
      footballRows.set(eventId,footballSnapshot(row,game,capturedAt,markets,scoreboard));
    }

    if (scoreboard) {
      let result;
      try { result = await fetchScoreboard({fetcher,sports,date,maxRequests:Number(maxRequests ?? requestLimit)}); }
      catch (error) {
        if (error instanceof SourceBlocked) await recordBlock(error);
        throw error;
      }
      requests = result.requests;
      for (const row of result.rows) {
        const {game,reason} = pairLotteryGame(row,schedule,row.league,row.capturedAt);
        if (!game) {
          unmatched.push({code:row.code,league:row.league,away:row.away,home:row.home,start:row.start,reason});
        } else if (row.odds && row.league === 'nba') {
          nbaRows.push(...observedMarkets(game,row.odds,'taiwan','taiwan-scoreboard',row.capturedAt));
        } else if (row.odds) {
          const markets = snapshotMarkets(row.odds);
          if (markets.length) saveFootball(row,game,row.capturedAt,markets);
        }
      }
      for (const sport of sports) counts[sport] = sport === 'nba' ? new Set(nbaRows.map(row => row.id)).size : footballRows.size;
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

    if (Object.values(counts).every(count => count === 0)) throw new Error('指定台北日期沒有可保存的賽前盤口' +
      (scoreboard ? '（' + requests + ' 筆請求）' + (unmatched.length ? '；配對失敗：' + JSON.stringify(unmatched) : '') : ''));
    const files = await storeSnapshots(dataDir,oddsFile,nbaRows,footballRows);
    if (commit) publishMain(files,date);
    const incomplete = offline && input.stopped ? String(input.stopped) : null;
    return {date,games:counts,files,...(scoreboard ? {requests,unmatched} : {}),...(incomplete ? {incomplete} : {})};
  });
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

async function main(args) {
  const {values} = parseArgs({args,options:{
    date:{type:'string'},sports:{type:'string'},input:{type:'string'},commit:{type:'boolean'},
    source:{type:'string'},'max-requests':{type:'string'},'max-age-minutes':{type:'string'}
  }});
  const result = await captureLotteryLines({
    date:values.date,sports:values.sports?.split(','),dataDir:join(repo,'preview/phase1/data'),
    oddsFile:join(repo,'football/official-odds-snapshots.json'),
    lock:join(git(['rev-parse','--path-format=absolute','--git-common-dir']),'lottery-lines.lock'),
    input:values.input === undefined ? undefined : JSON.parse(await readFile(resolve(values.input),'utf8')),
    source:values.source,maxRequests:values['max-requests'],maxAgeMinutes:values['max-age-minutes'],commit:values.commit
  });
  if (result.incomplete) console.warn('不完整：' + result.incomplete);
  console.log(JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
