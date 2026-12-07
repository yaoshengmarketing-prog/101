// NBA 例行賽逐球存檔。所有並排陣列均為 [客隊, 主隊]，隊伍欄以 0／1 指向同一順序。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseNbaBox, validNbaBox } from './nba-box.mjs';
import { day, easternDay, espnSite, isKnownNbaTeam, isNbaCupFinal, nbaTeamKey, shift } from './sports.mjs';
import {isDeepStrictEqual} from 'node:util';

export const nbaSummaryUrl = id => `${espnSite}/basketball/nba/summary?event=${id}`;
export const raceTargets = [10,15,20];
const sides = ['away','home'];
const sum = scores => scores.reduce((total, score) => total + score, 0);
const natural = value => Number.isInteger(value) && value >= 0;
const athleteId = value => typeof value === 'string' && /^\d+$/.test(value);
const sideIndex = value => value === 0 || value === 1;
const pair = (value, check) => Array.isArray(value) && value.length === 2 && value.every(check);
const validTeam = key => typeof key === 'string' && isKnownNbaTeam(key);
export const tipoffScore = game => game?.totals?.map(([total]) => total);
const regular = event => event.season?.type === 2 && !isNbaCupFinal(event.competitions?.[0]);
const final = status => status?.type?.completed === true && status.type.state === 'post' &&
  !/ABANDON|FORFEIT|SUSPEND|DELAY|POSTPONED|CANCEL/i.test(status.type.name ?? '');

export function tipoffCandidates(board) {
  if (!Array.isArray(board?.events)) throw new Error('找不到 NBA 賽程');
  return board.events.filter(event => {
    const competition = event.competitions?.[0];
    return athleteId(event.id) && Number.isFinite(Date.parse(event.date)) && Number.isInteger(event.season?.year) && regular(event) &&
      final(competition?.status ?? event.status) &&
      sides.every(side => validTeam(nbaTeamKey(competition?.competitors?.find(row => row.homeAway === side)?.team?.abbreviation)));
  }).map(event => ({
    id:event.id, start:event.date, season:event.season.year - 1,
    teams:sides.map(side => nbaTeamKey(event.competitions[0].competitors.find(row => row.homeAway === side).team.abbreviation)),
  }));
}

function seconds(clock) {
  const [a,b] = String(clock).split(':').map(Number);
  return b === undefined ? a : 60 * a + b;
}

function orderedPlays(summary) {
  // 補記事件先按節次與剩餘時間定位，同一時點才用事件序號。
  const plays = (Array.isArray(summary.plays) ? summary.plays : []).filter(play =>
    natural(play.period?.number) && play.period.number > 0 && Number.isFinite(seconds(play.clock?.displayValue)));
  return plays.toSorted((a,b) => a.period.number - b.period.number ||
    seconds(b.clock.displayValue) - seconds(a.clock.displayValue) ||
    Number(a.sequenceNumber) - Number(b.sequenceNumber));
}

function openingTip(plays, players, teamSide) {
  // 首節 12:00、0 比 0，兩位跳球員各代表一隊，第三位接球員和事件隊伍交叉核對。
  const opening = plays.filter(play => play.period.number === 1 && seconds(play.clock.displayValue) === 720 &&
    play.awayScore === 0 && play.homeScore === 0 && /^jump\s?ball$/i.test(play.type?.text ?? ''));
  for (const play of opening) {
    const participants = play.participants?.map(row => row.athlete?.id);
    if (participants?.length !== 3) continue;
    const [a,b,receiver] = participants.map(id => players.get(id)?.side);
    const winner = teamSide(play);
    if (sideIndex(a) && sideIndex(b) && a !== b && winner !== null && receiver === winner) {
      return {tip:[winner,a === 0 ? participants[0] : participants[1],a === 0 ? participants[1] : participants[0]]};
    }
  }
  return {tip:null, tipMissing:opening.length ? 'participants' : 'event'};
}

function fieldGoalAttempt(play) {
  // 兩分／三分出手包括投失、遭封阻及算進的妨礙中籃。罰球完全排除。
  return play.shootingPlay === true && (play.pointsAttempted === 2 || play.pointsAttempted === 3) &&
    !/free throw/i.test(play.type?.text ?? '');
}

export function parseNbaTipoff(summary, event) {
  const competition = summary.header?.competitions?.find(row => row.id === event.id);
  if (!competition || !final(competition.status) || summary.header.season?.type !== 2 ||
      Number(summary.header.season.year) - 1 !== event.season || Date.parse(competition.date) !== Date.parse(event.start)) {
    throw new Error('NBA 單場編號、日期、賽季或完賽狀態不符');
  }
  const competitors = sides.map(side => competition.competitors?.find(row => row.homeAway === side));
  if (competitors.some((row,i) => !row?.id || nbaTeamKey(row.team?.abbreviation) !== event.teams[i])) {
    throw new Error('NBA 單場隊伍不符');
  }
  const periods = competitors.map(row => (row.linescores ?? []).map(score => Number(score.displayValue ?? score.value)));
  const totals = periods.map(scores => [sum(scores),sum(scores.slice(0,2)),sum(scores.slice(2,4))]);
  if (periods[0].length < 4 || periods[0].length !== periods[1].length ||
      periods.some((scores,i) => !scores.every(natural) || totals[i][0] !== Number(competitors[i].score))) {
    throw new Error('NBA 各節比分不完整或加總不符');
  }
  const ids = competitors.map(row => row.id);
  const teamSide = play => {
    const side = ids.indexOf(play.team?.id);
    return side === -1 ? null : side;
  };
  const players = new Map();
  for (const group of summary.boxscore?.players ?? []) {
    const side = ids.indexOf(group.team?.id);
    if (!sideIndex(side)) continue;
    for (const table of group.statistics ?? []) {
      for (const {athlete} of table.athletes ?? []) {
        if (athleteId(athlete?.id) && typeof athlete.displayName === 'string') players.set(athlete.id,{side,name:athlete.displayName});
      }
    }
  }
  const plays = orderedPlays(summary);
  const opening = openingTip(plays,players,teamSide);
  const scoring = plays.filter(play => play.scoringPlay === true && [1,2,3].includes(play.scoreValue));
  const goals = plays.filter(fieldGoalAttempt);
  const make = play => {
    const side = play && teamSide(play);
    if (!sideIndex(side)) return null;
    const id = play.participants?.[0]?.athlete?.id;
    return [side,players.get(id)?.side === side ? id : null];
  };
  const first = scoring[0];
  // 首分可能是罰球。若第一筆的累計比分已超過該次得分，首分缺值。
  const firstScore = first && first.awayScore + first.homeScore === first.scoreValue ? make(first) : null;
  // 全場首球只計第一個命中的運動戰出手。
  const firstGoal = make(scoring.find(play => play.shootingPlay === true && play.scoreValue >= 2));
  const shot = play => play && sideIndex(teamSide(play)) && typeof play.scoringPlay === 'boolean' ? play.scoringPlay : null;
  const firstShot = shot(goals[0]);
  const teamShots = sides.map((_,i) => shot(goals.find(play => [i,null].includes(teamSide(play)))));
  const points = [0,0], maxLead = [0,0], race = Array.from(raceTargets,() => undefined);
  const byPeriod = Map.groupBy(scoring,play => play.period.number);
  let complete = true, lastPeriodComplete = false;
  // 重算有效得分，含罰球與延長賽。補登或改判後，部分逐球仍保留舊的累計比分。
  for (let i = 0; i < periods[0].length; i++) {
    const events = (byPeriod.get(i+1) ?? []).map(play => ({side:teamSide(play),value:play.scoreValue}));
    const scored = [0,0];
    for (const {side,value} of events) if (side !== null) scored[side] += value;
    const missing = periods.map((scores,side) => scores[i]-scored[side]);
    const coherent = missing.every(natural) && events.every(({side}) => side !== null);
    lastPeriodComplete = coherent && missing.every(n => n === 0);
    complete &&= lastPeriodComplete;
    const periodEnd = periods.map((scores,side) => points[side]+scores[i]);
    if (coherent) for (const {side,value} of events) {
      points[side] += value;
      // 9→12 算先達 10 分。等到已知進球達標時，若對手補上缺的分數也可能已達標，
      // 就無法從不完整的逐球資料分出先後，該門檻標缺值。
      for (const [j,target] of raceTargets.entries()) {
        if (race[j] === undefined && points[side] >= target) {
          race[j] = points[1-side]+missing[1-side] < target ? side : null;
        }
      }
      maxLead[side] = Math.max(maxLead[side],points[side]-points[1-side]);
    }
    for (const [j,target] of raceTargets.entries()) {
      if (race[j] === undefined && periodEnd.some(score => score >= target)) race[j] = null;
    }
    points.splice(0,2,...periodEnd);
  }
  // 尾分只需要最後一節或最後一段延長賽完整。較早的缺值不影響尾分隊伍。
  const last = scoring.at(-1);
  const lastScore = last?.period.number === periods[0].length && lastPeriodComplete ? teamSide(last) : null;
  const lead = complete ? maxLead : null;
  // 單雙由整數比分取餘數。全場含延長、下半場只含第三和第四節。
  const parity = [(totals[0][0] + totals[1][0]) % 2,(totals[0][1] + totals[1][1]) % 2,
    totals[0][0] % 2,totals[1][0] % 2];
  const quarterTotals = periods[0].slice(0,4).map((score,i) => score + periods[1][i]);
  const endedAt = competition.endDate ?? event.endedAt;
  const game = {start:event.start, day:day(event.start), teams:event.teams, periods, totals, quarterTotals, parity,
    ...(Date.parse(endedAt) > Date.parse(event.start) ? {endedAt} : {}), ...opening, firstScore, firstGoal, race:race.map(side => side ?? null), lastScore, firstShot, teamShots, lead};
  const relevant = [...(game.tip?.slice(1) ?? []),game.firstScore?.[1],game.firstGoal?.[1]].filter(Boolean);
  const market = parseNbaBox(summary.boxscore,ids);
  if ([...market.box.players,...market.box.teams].some(Boolean)) game.box = market.box;
  return {game, players:{...Object.fromEntries(relevant.map(id => [id,players.get(id).name])),...market.names}};
}

export function verifyTipoff(archive, season) {
  if (!Number.isInteger(season) || archive?.schema !== 1 || archive.season !== season || !Number.isFinite(Date.parse(archive.updatedAt)) ||
      !archive.games || Array.isArray(archive.games) || !archive.players || Array.isArray(archive.players) ||
      Object.entries(archive.players).some(([id,name]) => !athleteId(id) || typeof name !== 'string' || !name.trim())) {
    throw new Error('NBA 開局球季檔格式不符');
  }
  const hasPlayer = id => athleteId(id) && Object.hasOwn(archive.players,id);
  const validScoreEvent = row => row === null || Array.isArray(row) && row.length === 2 &&
    sideIndex(row[0]) && (row[1] === null || hasPlayer(row[1]));
  for (const [id,g] of Object.entries(archive.games)) {
    const validPeriods = pair(g.periods, scores => Array.isArray(scores) && scores.length >= 4 && scores.every(natural)) &&
      g.periods[0].length === g.periods[1].length;
    if (!athleteId(id) || !Number.isFinite(Date.parse(g.start)) || day(g.start) !== g.day ||
        (g.endedAt !== undefined && !(Date.parse(g.endedAt) > Date.parse(g.start))) ||
        Number(g.day.slice(0,4)) - Number(g.day.slice(5,7) < '07') !== season ||
        !pair(g.teams,validTeam) || g.teams[0] === g.teams[1] || !validPeriods ||
        !pair(g.totals, totals => Array.isArray(totals) && totals.length === 3 && totals.every(natural)) ||
        !g.periods.every((p,i) => [sum(p),sum(p.slice(0,2)),sum(p.slice(2,4))].every((n,j) => n === g.totals[i][j])) ||
        (g.quarterTotals !== undefined && (!Array.isArray(g.quarterTotals) || g.quarterTotals.length !== 4 ||
          !g.quarterTotals.every((n,i) => n === g.periods[0][i] + g.periods[1][i]))) ||
        !Array.isArray(g.parity) || g.parity.length !== 4 ||
        ![g.totals[0][0]+g.totals[1][0],g.totals[0][1]+g.totals[1][1],g.totals[0][0],g.totals[1][0]]
          .every((n,i) => n % 2 === g.parity[i]) ||
        !(g.tip === null ? ['event','participants'].includes(g.tipMissing) :
          Array.isArray(g.tip) && g.tip.length === 3 && sideIndex(g.tip[0]) && g.tip.slice(1).every(hasPlayer)) ||
        (g.box !== undefined && !validNbaBox(g.box,hasPlayer)) ||
        !validScoreEvent(g.firstScore) || !validScoreEvent(g.firstGoal) ||
        !Array.isArray(g.race) || g.race.length !== 3 || ![...g.race,g.lastScore].every(n => n === null || sideIndex(n)) ||
        !pair(g.teamShots,n => n === null || typeof n === 'boolean') ||
        !(g.firstShot === null || typeof g.firstShot === 'boolean') || !(g.lead === null || pair(g.lead,natural))) {
      throw new Error('NBA 開局賽事資料不符：' + id);
    }
  }
}

async function readArchive(file) {
  try { return JSON.parse(await readFile(file,'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function saveArchive(file, archive) {
  await mkdir(dirname(file),{recursive:true});
  const temporary = file + '.' + process.pid + '.tmp';
  const {games,...header} = archive;
  const rows = Object.entries(games).map(([id,game]) => `  "${id}":${JSON.stringify(game)}`);
  await writeFile(temporary,JSON.stringify(header).slice(0,-1) + ',"games":{\n' + rows.join(',\n') + '\n}}\n');
  await rename(temporary,file);
}

// 比分或開球時間更正時重讀完整摘要，使比分、節次和逐球欄位一起更新。
export async function updateNbaTipoff({dataDir, candidates, fetchGame, stamp, workers = 6,
  limit = Infinity, dryRun = false, onArchive}) {
  const bySeason = Map.groupBy(new Map(candidates.map(event => [event.id,event])).values(),event => event.season);
  const result = {requested:0,added:0,failed:[]};
  for (const [season,events] of bySeason) {
    const file = join(dataDir,'nba-tipoff',season + '.json');
    const prior = await readArchive(file);
    if (prior) verifyTipoff(prior,season);
    const archive = prior ?? {schema:1,season,players:{},games:{}};
    const needed = events.filter(event => {
      const previous = archive.games[event.id];
      return !previous || event.score &&
        (!isDeepStrictEqual(tipoffScore(previous),event.score) || !isDeepStrictEqual(previous.teams,event.teams) ||
          Date.parse(previous.start) !== Date.parse(event.start));
    }).sort((a,b) => Date.parse(b.start) - Date.parse(a.start)).slice(0,Math.max(0,limit - result.requested));
    result.requested += needed.length;
    let next = 0;
    const rows = [];
    await Promise.all(Array.from({length:Math.min(workers,needed.length)},async () => {
      while (next < needed.length) {
        const event = needed[next++];
        try {
          const row = await fetchGame(event);
          if (!row) throw new Error('未取得可核對的完賽摘要');
          if (event.score && !isDeepStrictEqual(tipoffScore(row.game),event.score)) {
            throw new Error('完賽摘要與比分板不符');
          }
          rows.push([event.id,row]);
        } catch (error) { result.failed.push([event.id,error.message]); }
      }
    }));
    const backfilled = [], corrected = [];
    for (const [id,{game,players}] of rows.sort(([a],[b]) => a.localeCompare(b))) {
      const previous = archive.games[id], before = tipoffScore(previous), after = tipoffScore(game);
      if (!previous) backfilled.push(id);
      else if (!isDeepStrictEqual(before,after)) corrected.push({key:id,before,after});
      archive.games[id] = {...(isDeepStrictEqual(previous?.teams,game.teams) ? previous : {}),...game};
      Object.assign(archive.players,players);
    }
    if (rows.length) {
      archive.updatedAt = stamp;
      verifyTipoff(archive,season);
      if (!dryRun) await saveArchive(file,archive);
      result.added += backfilled.length;
    }
    onArchive?.(archive,{backfilled,corrected});
  }
  return result;
}

export function repairNbaTipoff({games, request, ...options}) {
  return updateNbaTipoff({...options,candidates:[...(options.candidates ?? []),
    ...games.filter(game => game.status === 'final')],fetchGame:async event =>
    (await request('nba.tipoff.' + event.id,'ESPN',nbaSummaryUrl(event.id),JSON.parse,
      payload => parseNbaTipoff(payload,event),undefined,1)).data});
}

// 單次補舊資料只讀已存在的檔案，日常增量永遠不回抓已存場次。
async function enrichCachedSeason({dataDir,rawDirs,season}) {
  const file = join(dataDir,'nba-tipoff',season + '.json');
  const archive = await readArchive(file);
  verifyTipoff(archive,season);
  let added = 0;
  const missing = [];
  for (const [id,game] of Object.entries(archive.games)) {
    if (game.box) continue;
    let summary = null;
    for (const directory of rawDirs) {
      summary = await readArchive(join(directory,'summary-' + id + '.json'));
      if (summary) break;
    }
    if (!summary) { missing.push(id); continue; }
    const parsed = parseNbaTipoff(summary,{id,season,start:game.start,teams:game.teams});
    if (!parsed.game.box) { missing.push(id); continue; }
    game.box = parsed.game.box;
    for (const [athlete,name] of Object.entries(parsed.players)) archive.players[athlete] ??= name;
    added++;
  }
  if (added) {
    archive.updatedAt = new Date().toISOString();
    verifyTipoff(archive,season);
    await saveArchive(file,archive);
  }
  console.log(JSON.stringify({cached:added,network:0,missing}));
}

async function backfill({dataDir,rawDir,from,through}) {
  const now = new Date();
  if (![from,through].every(value => /^\d{4}-\d\d-\d\d$/.test(value ?? '')) || from > through || through > easternDay(now)) {
    throw new Error('請指定美東日期 --from YYYY-MM-DD --through YYYY-MM-DD');
  }
  const counts = {cached:0,network:0};
  let nextRequest = 0;
  async function load(file,url) {
    const cached = rawDir ? await readArchive(join(rawDir,file)) : null;
    if (cached) { counts.cached++; return cached; }
    for (let attempt = 0; attempt < 2; attempt++) {
      const start = Math.max(Date.now(),nextRequest);
      nextRequest = start + 400;
      await delay(start - Date.now());
      counts.network++;
      try {
        const response = await fetch(url,{signal:AbortSignal.timeout(15000)});
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return await response.json();
      } catch (error) { if (attempt === 1) throw error; }
    }
  }
  const candidates = [];
  for (let date = from; date <= through; date = shift(date,1)) {
    const key = date.replaceAll('-','');
    const board = await load('scoreboard-' + key + '.json',`${espnSite}/basketball/nba/scoreboard?dates=${key}`);
    candidates.push(...tipoffCandidates(board));
  }
  const result = await updateNbaTipoff({dataDir,candidates,stamp:now.toISOString(),fetchGame:async event =>
    parseNbaTipoff(await load('summary-' + event.id + '.json',nbaSummaryUrl(event.id)),event)});
  console.log(JSON.stringify({...counts,...result},null,2));
  if (result.failed.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = new Map(Array.from({length:Math.floor((process.argv.length - 2) / 2)},(_,i) => process.argv.slice(2 + i*2,4 + i*2)));
  const dataDir = args.get('--out') ?? fileURLToPath(new URL('../data',import.meta.url));
  const season = Number(args.get('--enrich-cached-season'));
  if (Number.isInteger(season) && args.get('--raw')) {
    await enrichCachedSeason({dataDir,season,rawDirs:args.get('--raw').split(',')});
  } else {
    await backfill({from:args.get('--from'),through:args.get('--through'),rawDir:args.get('--raw'),dataDir});
  }
}
