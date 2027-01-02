import {readFile, mkdir} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';
import {footballCompetitions} from './football-scoreboard-history.mjs';
import {writeJsonAtomic, recentResultStart} from './match-integrity.mjs';
import {day, shift, espnSite} from './sports.mjs';

export const cornerDataDir = fileURLToPath(new URL('../data/',import.meta.url));
export const cornerLeagues = new Map(footballCompetitions.map(row => [row.id,row]));
export const cornerDirectories = ['football-corners','football-corner-lines'];
export const cornerSeason = start => {
  const [year,month] = day(start).split('-').map(Number);
  return year - Number(month < 7);
};
export const cornerPair = values => Array.isArray(values) && values.length === 2 &&
  values.every(value => Number.isSafeInteger(value) && value >= 0);
const time = Date.parse;
const equalPair = (a,b) => a?.length === 2 && b?.length === 2 && a.every((value,i) => value === b[i]);
export const sameCornerGame = (a,b) => equalPair(a?.teams,b?.teams) && time(a.start) === time(b.start);
export const cornerTeams = game => [game.home?.id,game.away?.id].map(id => String(id ?? ''));
const validTeams = teams => teams?.length === 2 && teams[0] !== teams[1] && teams.every(id => /^\d+$/.test(id) && Number(id) > 0);
const integer = value => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
const kind = play => play?.type?.type;
const period = play => play?.period?.number;
const endOfHalf = ['halftime','end-regular-time'];
const endText = [/^First Half ends\b/i,/^(Second Half|Regular Time) ends\b/i];

function commentary(payload, ids, names, extended) {
  const rows = (Array.isArray(payload.commentary) ? payload.commentary : []).filter(Boolean);
  const ordered = rows.every(row => Number.isFinite(row.sequence)) ? rows.toSorted((a,b) => a.sequence - b.sequence) : rows;
  const plays = ordered.map(row => row.play);
  const markers = endOfHalf.map((type,i) => [...payload.keyEvents ?? [],...plays].find(play =>
    kind(play) === type && period(play) === i + 1));
  const boundary = ordered.findIndex(row => markers[1]?.id && row.play?.id === markers[1].id || endText[1].test(row.text));
  // 事件順序與真實時間都能指認正規時間終點。缺少終點時，延長賽整場留空。
  const endTime = time(markers[1]?.wallclock);
  const counts = [[0,0],[0,0]], all = [0,0], awardBeforeWhistle = [];
  const seen = new Map();
  let invalid = false;
  for (const [index,row] of ordered.entries()) {
    const play = row.play;
    if (kind(play) !== 'corner-awarded') continue;
    const playerTeam = play.team ?? {};
    const teamId = String(playerTeam.id ?? '');
    const side = teamId ? ids.indexOf(teamId) :
      names.filter(name => name && name === playerTeam.displayName).length === 1 ? names.indexOf(playerTeam.displayName) : -1;
    const half = period(play);
    const id = String(play.id ?? '');
    const signature = half + '/' + side;
    const stamp = time(play.wallclock);
    const beforeEnd = boundary >= 0 ? index < boundary : Number.isFinite(stamp) && stamp <= endTime;
    if (!id || side < 0 || !(extended ? [1,2,3,4] : [1,2]).includes(half) ||
        seen.has(id) && seen.get(id) !== signature ||
        extended && (half <= 2 ? !beforeEnd : boundary >= 0 && beforeEnd)) {
      invalid = true;
      continue;
    }
    if (seen.has(id)) continue;
    seen.set(id,signature);
    all[side]++;
    if (half <= 2) counts[half - 1][side]++;
    const next = ordered.slice(index + 1).find(other => other.play?.id !== play.id &&
      (other.play || other.text));
    if (half <= 2 && next && (kind(next.play) === endOfHalf[half - 1] || endText[half - 1].test(next.text))) {
      awardBeforeWhistle.push(side);
    }
  }
  // 沒有角球事件時無法區分零角球與逐球資料缺漏。
  const reliable = seen.size > 0 && !invalid && markers.every(Boolean);
  return {all:reliable ? all : null, full:reliable ? all.map((_,i) => counts[0][i] + counts[1][i]) : null,
    half:reliable ? counts[0] : null, awardBeforeWhistle:reliable ? awardBeforeWhistle : [],
    endedAt:markers[1]?.wallclock ?? null};
}

// 固定於一場已有雙來源證據的官方角球勘誤。不可套用其他賽事或
// 未核實的不同原始數字；保留 ESPN 原觀測，不猜測應移除哪次角球事件。
const officialCornerCorrection = {
  key:'ger.1/401884692',start:'2026-12-19T14:30Z',teams:['10388','127'],score:[1,1],
  rawFull:[7,5],half:[3,4],full:[6,5],
  officialUrl:'https://www.bundesliga.com/de/bundesliga/spieltag/2026-2027/14/sv-elversberg-vs-hamburger-sv/stats',
  halfUrl:'https://www.sofascore.com/news/elversberg-1-1-hamburger-sv-19-shots-but-only-a-point-for-the-hosts',
  rawUrl:'https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/summary?event=401884692',
  verifiedOn:'2027-01-01'
};

export function applyVerifiedCornerCorrection(key, archived, match) {
  const evidence = officialCornerCorrection;
  if (key !== evidence.key || !match || !sameCornerGame(evidence,archived) ||
      !equalPair(archived.score,evidence.score) || !sameCornerGame(archived,match) ||
      key !== match.league + '/' + match.eventId || match.extended ||
      !equalPair(match.full,evidence.rawFull) || !equalPair(match.half,evidence.half)) return match;
  return {...match,full:[...evidence.full],correction:{
    kind:'official-full-time',rawFull:[...evidence.rawFull],rawHalf:[...evidence.half],
    rawUrl:evidence.rawUrl,officialUrl:evidence.officialUrl,halfUrl:evidence.halfUrl,
    verifiedOn:evidence.verifiedOn
  }};
}

export function parseCornerSummary(payload, key, archived, season, observedAt) {
  const [league,eventId] = key.split('/');
  const header = payload?.header;
  const game = header?.competitions?.find(row => String(row.id) === eventId);
  const status = game?.status?.type;
  const extraStatus = /^STATUS_(?:FINAL_AET|FULL_TIME_ET|AFTER_EXTRA_TIME|EXTRA_TIME_COMPLETE|FINAL_PEN|FULL_TIME_PEN|FULL_PEN|AFTER_PENALTIES|PENALTIES_COMPLETE|PENALTY_SHOOTOUT_COMPLETE)$/.test(status?.name);
  const european = cornerLeagues.get(league)?.europe;
  if (String(header?.id) !== eventId || Number(header?.season?.year) !== season ||
      !Number.isFinite(time(game?.date)) || time(game.date) !== time(archived.start) ||
      status?.completed !== true || status.name !== 'STATUS_FULL_TIME' && !(european && extraStatus)) {
    return {reason:'identity-or-status'};
  }
  const sides = ['home','away'].map(side => game.competitors?.find(row => row.homeAway === side));
  const ids = sides.map(row => String(row?.team?.id ?? ''));
  const scores = sides.map(row => integer(row?.score));
  if (!validTeams(ids) || !equalPair(ids,archived.teams) ||
      !(equalPair(scores,archived.score) || extraStatus && cornerPair(archived.shootout) &&
        equalPair(scores,archived.score.map((score,i) => score + archived.shootout[i])))) {
    return {reason:'teams-or-score'};
  }
  const official = ids.map(id => {
    const boxes = payload.boxscore?.teams?.filter(row => String(row.team?.id) === id) ?? [];
    const stats = boxes.length === 1 ? boxes[0].statistics?.filter(stat => stat.name === 'wonCorners') : null;
    return stats?.length === 1 ? integer(stats[0].displayValue) : null;
  });
  const extended = european && (extraStatus || archived.extended ||
    Number(game.status.period) > 2 || payload.keyEvents?.some(play => period(play) > 2));
  const events = commentary(payload,ids,sides.map(row => row.team.displayName),extended);
  const verified = equalPair(events.all,official);
  if (!extended && !cornerPair(official)) return {reason:'missing-won-corners'};
  const full = extended ? verified || equalPair(events.full,official) ? events.full : null : official;
  const half = full && equalPair(events.full,full) ? events.half : null;
  const endedAt = [archived.endedAt,game.endDate,extended ? null : events.endedAt]
    .find(value => time(value) > time(archived.start) && time(value) <= time(observedAt)) ?? null;
  const match = {eventId,league,start:archived.start,endedAt,teams:ids,full,half,observedAt,
    ...(!full ? {reason:'unverified-regulation'} : {}),
    ...(european && archived.stage && archived.stage !== 'league-phase' ? {stage:archived.stage} : {}),
    ...(extended ? {extended:true,wonCorners:cornerPair(official) ? official : null,commentaryFull:events.all} :
      (european || league === 'aus.1') && !half && events.all ? {commentaryFull:events.all} : {})};
  return {match:applyVerifiedCornerCorrection(key,archived,match),awardBeforeWhistle:events.awardBeforeWhistle,commentaryAll:events.all};
}

export async function readCornerJson(dataDir, ...parts) {
  try { return JSON.parse(await readFile(join(dataDir,...parts),'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

export async function writeCornerJson(dataDir, parts, value) {
  const file = join(dataDir,...parts);
  await mkdir(dirname(file),{recursive:true});
  await writeJsonAtomic(file,value);
}

export async function readCornerArchive(dataDir, directory, season) {
  return await readCornerJson(dataDir,directory,season + '.json') ?? {season,updatedAt:null,matches:{}};
}

export function storeCornerMatch(archive, key, match) {
  const prior = archive.matches[key];
  // 同一完賽結果沿用原時間及已知終場。來源附帶欄位只有包含核對證據時才保存。
  if (prior && sameCornerGame(prior,match)) {
    match = {...match,start:prior.start,endedAt:prior.endedAt ?? match.endedAt};
    if (time(prior.endedAt) === time(match.endedAt)) match.endedAt = prior.endedAt;
    if (isDeepStrictEqual(prior,{...match,observedAt:prior.observedAt})) return false;
  }
  archive.matches[key] = match;
  if (!(time(archive.updatedAt) >= time(match.observedAt))) archive.updatedAt = match.observedAt;
  return true;
}

export async function completedCornerGames(dataDir, season, now, backfill = false) {
  const history = await readCornerJson(dataDir,'football-history',season + '.json') ?? {};
  // 歐戰積分榜的比分底稿只含聯賽階段。淘汰賽從既有逐日快照取得身分與終場比分。
  if (!backfill) {
    const snapshots = await Promise.all(Array.from({length:7},(_,i) =>
      readCornerJson(dataDir,'daily',shift(day(now),-6 + i) + '.json')));
    snapshots.push(await readCornerJson(dataDir,'today.json'));
    for (const snapshot of snapshots) for (const league of snapshot?.leagues ?? []) {
      if (!cornerLeagues.get(league.id)?.europe) continue;
      for (const game of league.games ?? []) {
        const eventId = game.espnId ?? game.id;
        const key = league.id + '/' + eventId;
        if (!/^\d+$/.test(eventId) || !Number.isFinite(time(game.start)) || game.status !== 'final' || game.stage === 'league-phase' ||
            cornerSeason(game.start) !== season || !cornerPair(game.score) || !validTeams(cornerTeams(game))) continue;
        history[key] = {start:game.start,teams:cornerTeams(game),score:game.score.toReversed(),endedAt:game.endedAt,
          stage:game.stage,extended:game.extended,shootout:game.periodScores?.shootout?.toReversed()};
      }
    }
  }
  return Object.fromEntries(Object.entries(history).filter(([key,row]) =>
    /^\d+$/.test(key.split('/')[1]) && cornerLeagues.has(key.split('/')[0]) &&
    validTeams(row?.teams) && cornerPair(row.score) && time(row.start) < now));
}

export function cornerCoverage(history, archive) {
  const perLeague = Object.fromEntries([...cornerLeagues.keys()].map(id => [id,{expected:0,stored:0,halfAvailable:0}]));
  const totals = {updatedAt:archive.updatedAt,expected:0,stored:0,halfAvailable:0,perLeague};
  for (const [key,row] of Object.entries(history)) {
    const league = perLeague[key.split('/')[0]];
    const stored = archive.matches[key];
    league.expected++;
    totals.expected++;
    if (!sameCornerGame(row,stored) || !cornerPair(stored.full)) continue;
    league.stored++;
    totals.stored++;
    if (!cornerPair(stored.half)) continue;
    league.halfAvailable++;
    totals.halfAvailable++;
  }
  return totals;
}

export const cornerWindow = now => recentResultStart(now,7);
export const cornerRunId = () => process.env.GITHUB_RUN_ID ? process.env.GITHUB_RUN_ID + '/' + process.env.GITHUB_RUN_ATTEMPT : null;
export async function writeCornerStatus(dataDir, patch, source, sourceState) {
  const status = await readCornerJson(dataDir,'status.json') ?? {};
  const prior = status.footballCorners ?? {};
  const sourceStatus = {...prior.sourceStatus};
  if (source && sourceState) sourceStatus[source] = sourceState;
  status.footballCorners = {...prior,...patch,
    ...(Object.hasOwn(patch,'updatedAt') ? {updatedAt:patch.updatedAt ?? prior.updatedAt ?? null} : {}),
    sourceStatus:{...sourceStatus,...patch.sourceStatus}};
  await writeCornerJson(dataDir,['status.json'],status);
}

const challenge = /cf-chl|captcha|just a moment|verify (?:that )?you are human|attention required|restricted access/i;
// 每一來源的呼叫端依序等待。逾時涵蓋回應本文，不更換端點，也不自動重試。
export function cornerRequester({fetcher = fetch, clock = Date.now, wait = delay, budget = 120000,
  runId = cornerRunId(), prior, timeout = 6000} = {}) {
  const deadline = clock() + budget;
  let requests = 0;
  let lastStart = prior?.runId && prior.runId === runId ? time(prior.attemptedAt) : -Infinity;
  const state = {...prior};
  if (prior?.runId !== runId || !runId) delete state.stopped;
  async function request(url, decode = JSON.parse) {
    if (state.stopped) return {reason:state.stopped};
    const spacing = Math.max(0,lastStart + 500 - clock());
    if (clock() + spacing >= deadline) return {reason:'budget'};
    if (spacing) await wait(spacing);
    const remaining = deadline - clock();
    if (remaining <= 0) return {reason:'budget'};
    lastStart = clock();
    requests++;
    Object.assign(state,{runId,attemptedAt:new Date(lastStart).toISOString()});
    const signal = AbortSignal.timeout(Math.max(1,Math.min(timeout,remaining)));
    const stop = reason => {
      state.stopped = state.lastError = reason;
      return {reason};
    };
    try {
      const response = await fetcher(url,{headers:{
        'User-Agent':'Mozilla/5.0 (compatible; Yuncai101Phase1/1.0)',
        Accept:'application/json,text/html;q=0.9,*/*;q=0.1',
      },signal});
      if ([403,429].includes(response.status)) return stop('HTTP ' + response.status);
      if (response.headers.get('cf-mitigated') === 'challenge') return stop('verification');
      const body = await response.text();
      if (/^\s*</.test(body) && (/cf-chl/i.test(body) ||
          challenge.test(body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'')))) return stop('verification');
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = decode(body);
      if (challenge.test(String(data?.errorType ?? ''))) return stop('verification');
      state.lastSuccessAt = new Date(clock()).toISOString();
      delete state.lastError;
      return {data,observedAt:state.lastSuccessAt};
    } catch (error) {
      state.lastError = error.cause?.code ?? (error.name === 'TimeoutError' ? 'timeout' : error.message);
      return {reason:state.lastError};
    }
  }
  return {request,state,get requests() { return requests; }};
}

export async function fetchCornerSummary(source, key, archived, season) {
  const [league,eventId] = key.split('/');
  const result = await source.request(`${espnSite}/${cornerLeagues.get(league).api}/summary?event=${eventId}`);
  return result.data ? parseCornerSummary(result.data,key,archived,season,result.observedAt) : result;
}
