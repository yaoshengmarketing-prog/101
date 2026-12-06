import { execFileSync } from 'node:child_process';
import { closeSync, openSync, unlinkSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { loadOddsSnapshots, LOTTERY, snapshotMarkets } from '../../../football/scripts/official-odds.mjs';
import { footballSeason } from './football-pregame.mjs';
import { appendLineObservations, storeLineObservations, verifyLineSnapshots } from './nba-line-snapshots.mjs';
import { matchOdds, parseOfficialFootball } from './odds.mjs';
import { taiwanObservations } from './snapshot-nba-taiwan.mjs';
import { day, shift } from './sports.mjs';

const repo = fileURLToPath(new URL('../../..',import.meta.url));
const endpoint = new URL('/services/content/get',LOTTERY);
const sportCode = {nba:'BKB',football:'FBL'};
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

function pair(row,schedule,league,capturedAt) {
  const candidates = schedule.filter(game => game.league === league && game.status !== 'postponed' &&
    game.start > capturedAt && Math.abs(Date.parse(game.start)-Date.parse(row.start)) <= 15*60000 &&
    matchOdds(game,[row],league,'taiwan')?.reversed === false);
  if (candidates.length !== 1) throw new Error('ESPN 賽程無唯一的主客與開賽時間配對：' + (row.eventCode ?? row.odds.code));
  return candidates[0];
}

export async function captureLotteryLines({date,sports,dataDir,oddsFile,lock,fetcher=fetch,input,commit=false}) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || day(date + 'T12:00:00+08:00') !== date)
    throw new Error('請指定有效的台北日期 YYYY-MM-DD');
  if (!sports?.length || new Set(sports).size !== sports.length || sports.some(sport => !Object.hasOwn(sportCode,sport)))
    throw new Error('請以 --sports nba,football 指定運動');

  const offline = input !== undefined;
  if (offline && (!input || typeof input !== 'object' || Array.isArray(input))) throw new Error('匯入檔必須是 JSON 物件');
  return withLock(lock,async () => {
    const blockedFile = lock + '.blocked';
    if (!offline && await read(blockedFile)) throw new Error('台灣運彩來源曾擋下請求。已暫停連線，可用 --input 匯入保存的公開回應');
    if (commit) prepareMain();
    const season = footballSeason(date + 'T12:00:00+08:00');
    const schedule = await fixtures(dataDir,date,season);
    const archiveFile = join(dataDir,'nba-line-snapshots',season + '.json');
    const nbaRows = [], footballRows = new Map();
    const counts = {};

    for (const sport of sports) {
      let parsed;
      try {
        const entry = offline ? input[sport] : await fetchOfficial(fetcher,sport,date);
        if (!entry) throw new Error('匯入檔缺少 ' + sport + ' 的回應');
        parsed = parseResponse(entry,Date.now());
      } catch (error) {
        if (!offline && error instanceof SourceBlocked) await writeFile(blockedFile,error.message + '\n');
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
          const eventId = String(game.espnId);
          if (footballRows.has(eventId)) throw new Error('足球快照有重複賽事：' + eventId);
          footballRows.set(eventId,{
            eventId,kickoffUTC:new Date(row.start).toISOString(),lotteryEventId:row.odds.code,
            matchedHomeId:game.home.id,matchedAwayId:game.away.id,
            officialTeams:{home:row.home,away:row.away},capturedAt,source:LOTTERY,sourcePage:LOTTERY,markets
          });
        }
        counts.football = footballRows.size;
      }
      if (!offline && sport !== sports.at(-1)) await delay(interval);
    }

    if (Object.values(counts).every(count => count === 0)) throw new Error('指定台北日期沒有可保存的賽前盤口');
    let footballOdds;
    if (footballRows.size) {
      footballOdds = await loadOddsSnapshots(oddsFile);
      for (const [id,row] of footballRows) {
        if (Date.parse(footballOdds[id]?.capturedAt) > Date.parse(row.capturedAt)) continue;
        if (footballOdds[id]?.capturedAt === row.capturedAt && !isDeepStrictEqual(footballOdds[id],row))
          throw new Error('同一擷取時間的足球盤口互相衝突：' + id);
        footballOdds[id] = row;
      }
    }
    const files = [];
    if (nbaRows.length) {
      const archive = JSON.parse(await read(archiveFile) ?? 'null') ?? {schema:1,season,games:{}};
      verifyLineSnapshots(archive,season);
      verifyLineSnapshots(appendLineObservations(archive,nbaRows),season);
      await storeLineObservations(dataDir,season,nbaRows);
      files.push(archiveFile,join(dataDir,'nba-line-snapshots',season + '-totals.json'));
    }
    if (footballOdds) {
      const temporary = oddsFile + '.' + process.pid + '.tmp';
      await writeFile(temporary,json(footballOdds));
      await rename(temporary,oddsFile);
      files.push(oddsFile);
    }
    if (commit) publishMain(files,date);
    return {date,games:counts,files};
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
  git(['add','--',...files]);
  if (!git(['diff','--cached','--name-only','--',...files])) return;
  git(['commit','--only','-m','更新台灣運彩盤口 ' + date,'--',...files]);
  git(['pull','--rebase','origin','main']);
  git(['push','origin','HEAD:main']);
}

async function main(args) {
  const {values} = parseArgs({args,options:{
    date:{type:'string'},sports:{type:'string'},input:{type:'string'},commit:{type:'boolean'}
  }});
  const result = await captureLotteryLines({
    date:values.date,sports:values.sports?.split(','),dataDir:join(repo,'preview/phase1/data'),
    oddsFile:join(repo,'football/official-odds-snapshots.json'),
    lock:join(git(['rev-parse','--path-format=absolute','--git-common-dir']),'lottery-lines.lock'),
    input:values.input === undefined ? undefined : JSON.parse(await readFile(resolve(values.input),'utf8')),
    commit:values.commit
  });
  console.log(JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
