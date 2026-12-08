// 賽前全場主盤。開賽後、回填自舊歷史檔或來自前一次批次的冷凍值都不算新觀測。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { day, isKnownNbaTeam, shift } from './sports.mjs';
import { footballSeason } from './football-pregame.mjs';
import { matchOdds } from './odds.mjs';
import { diskFiles } from './lottery-file-store.mjs';

const channels = {
  taiwan:['taiwan-official','taiwan-scoreboard'],
  international:['pinnacle','espn-draftkings'],
};
const selections = {moneyline:['away','home'],spread:['away','home'],total:['over','under']};
const canonicalTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const rowBody = ({status,line,prices}) => ({status,line,prices});
const sameBody = (a,b) => isDeepStrictEqual(rowBody(a),rowBody(b));

function validMarket(market,{status,line,prices}) {
  const keys = selections[market];
  return keys && ['available','suspended','unreported'].includes(status) && object(prices) &&
    (line === null ? market === 'moneyline' || status === 'suspended' :
      market !== 'moneyline' && Number.isFinite(line) && (market !== 'total' || line > 0)) &&
    Object.entries(prices).every(([key,n]) => keys.includes(key) && Number.isFinite(n) && n > 1) &&
    (status === 'suspended' || market !== 'moneyline' || Object.keys(prices).length > 0);
}

const marketTeam = key => typeof key === 'string' && isKnownNbaTeam(key);
const validIdentity = row => /^[0-9]+$/.test(row.id ?? '') && canonicalTime(row.start) &&
  marketTeam(row.away) && marketTeam(row.home) && row.away !== row.home;
const channelKey = row => [row.kind,row.channel,row.market].join('/');
const validChannel = row => Object.hasOwn(channels,row.kind) && channels[row.kind].includes(row.channel) &&
  Object.hasOwn(selections,row.market);

function change(previous,current) {
  return {
    lineChanged:!!previous && previous.line !== current.line,
    sameLinePriceChanged:!!previous && previous.line === current.line && !isDeepStrictEqual(previous.prices,current.prices),
    statusChanged:!!previous && previous.status !== current.status,
  };
}

// 同一狀態只存第一次和最後一次看見的時間。匯入較舊資料時保留兩端的實際觀測，重算變動。
function mergeSeries(series, observedAt, body) {
  const points = new Map(series.flatMap(row =>
    [[row.firstObservedAt,rowBody(row)],[row.lastObservedAt,rowBody(row)]]));
  if (points.has(observedAt) && !sameBody(points.get(observedAt),body)) throw new Error('同一時刻的盤口觀測互相衝突');
  points.set(observedAt,body);
  const result = [];
  for (const [stamp,current] of [...points].sort(([a],[b]) => a.localeCompare(b))) {
    const prior = result.at(-1);
    if (prior && sameBody(prior,current)) prior.lastObservedAt = stamp;
    else result.push({...current,firstObservedAt:stamp,lastObservedAt:stamp,...change(prior,current)});
  }
  return result;
}

export function appendLineObservations(archive,rows) {
  const result = structuredClone(archive);
  for (const row of rows) {
    if (!validIdentity(row) || footballSeason(row.start) !== result.season || !canonicalTime(row.observedAt) ||
        row.observedAt >= row.start || !validChannel(row) || !validMarket(row.market,row)) throw new Error('盤口觀測格式不符');
    // 改期的場次保有原時段紀錄。總分門檻只採與完賽時間一致的時段。
    const fixture = row.id + '/' + row.start;
    const game = result.games[fixture] ??= {start:row.start,away:row.away,home:row.home,markets:{}};
    if (game.away !== row.away || game.home !== row.home) throw new Error('盤口賽事隊伍不符');
    const key = channelKey(row);
    game.markets[key] = mergeSeries(game.markets[key] ?? [],row.observedAt,rowBody(row));
  }
  return result;
}

export function verifyLineSnapshots(archive,season) {
  if (archive?.schema !== 1 || archive.season !== season || !Number.isInteger(season) || !object(archive.games)) {
    throw new Error('盤口快照球季檔格式不符');
  }
  for (const [fixture,game] of Object.entries(archive.games)) {
    const id = fixture.split('/')[0];
    if (!validIdentity({...game,id}) || fixture !== id + '/' + game.start || footballSeason(game.start) !== season || !object(game.markets) ||
        !Object.keys(game.markets).length) throw new Error('盤口快照賽事不符：' + id);
    for (const [key,series] of Object.entries(game.markets)) {
      const [kind,channel,market] = key.split('/');
      if (!validChannel({kind,channel,market}) || channelKey({kind,channel,market}) !== key ||
          !Array.isArray(series) || !series.length) throw new Error('盤口快照玩法不符：' + key);
      let prior;
      for (const row of series) {
        if (!validMarket(market,row) || !canonicalTime(row.firstObservedAt) || !canonicalTime(row.lastObservedAt) ||
            row.firstObservedAt > row.lastObservedAt || row.lastObservedAt >= game.start ||
            prior && (prior.lastObservedAt >= row.firstObservedAt || sameBody(prior,row)) ||
            Object.entries(change(prior,row)).some(([flag,value]) => row[flag] !== value)) {
          throw new Error('盤口觀測時序或變動不符：' + id + '/' + key);
        }
        prior = row;
      }
    }
  }
}

export function latestTotals(archive) {
  const totals = {};
  for (const [fixture,{markets}] of Object.entries(archive.games)) {
    const groups = {};
    for (const [kind,options] of Object.entries(channels)) {
      const available = options.map(channel => markets[[kind,channel,'total'].join('/')]?.findLast(row =>
        row.status !== 'suspended' && Number.isFinite(row.line))).filter(Boolean);
      const last = kind === 'taiwan' ? available[0] :
        available.sort((a,b) => b.lastObservedAt.localeCompare(a.lastObservedAt))[0];
      if (last) groups[kind] = last.line;
    }
    if (Object.keys(groups).length) totals[fixture] = groups;
  }
  return {schema:1,season:archive.season,games:totals};
}

export function observedMarkets(game, market, kind, channel, observedAt, marketStatus = {}) {
  const start = new Date(game.start).toISOString();
  if (!canonicalTime(observedAt) || observedAt >= start || !game.espnId) return [];
  return Object.entries(selections).flatMap(([key,sides]) => {
    const line = key === 'moneyline' ? null : market?.[key] ?? null;
    const quoted = key === 'moneyline' ? market?.moneyline : market?.[key + 'Price'];
    const prices = Object.fromEntries(sides.filter(side => Number.isFinite(quoted?.[side]) && quoted[side] > 1)
      .map(side => [side,quoted[side]]));
    const status = marketStatus[key] ?? 'unreported';
    const quote = {market:key,line,prices,status};
    return validMarket(key,quote) ? [{id:String(game.espnId),start,away:game.away.key,home:game.home.key,kind,channel,observedAt,...quote}] : [];
  });
}

async function read(path) {
  try { return JSON.parse(await readFile(path,'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
export function capturedNbaMarket(archive,game,asOf,channel='taiwan-official') {
  if (!archive || !game.espnId || !Number.isFinite(Date.parse(game.start))) return undefined;
  const start = new Date(game.start).toISOString();
  const saved = archive.games[game.espnId + '/' + start];
  if (!saved || saved.away !== game.away.key || saved.home !== game.home.key) return undefined;
  const market = {};
  const suspended = [];
  let latest = -Infinity;
  for (const key of Object.keys(selections)) {
    const row = saved.markets['taiwan/' + channel + '/' + key]?.findLast(row => Date.parse(row.firstObservedAt) <= asOf);
    if (!row) continue;
    const last = Date.parse(row.lastObservedAt);
    latest = Math.max(latest,last <= asOf ? last : Date.parse(row.firstObservedAt));
    if (row.status === 'suspended') {
      suspended.push(key);
      continue;
    }
    if (key !== 'moneyline') market[key] = row.line;
    if (Object.keys(row.prices).length) market[key === 'moneyline' ? key : key + 'Price'] = row.prices;
  }
  if (suspended.length) market.suspended = suspended;
  return Object.keys(market).length ? {...market,capturedAt:new Date(latest).toISOString()} : undefined;
}

export async function storeLineObservations(dataDir,season,rows,io = diskFiles,onArchive) {
  const file = join(dataDir,'nba-line-snapshots',season + '.json');
  const projectedFile = join(dataDir,'nba-line-snapshots',season + '-totals.json');
  const previous = await io.readJson(file);
  const existing = previous ?? {schema:1,season,games:{}};
  verifyLineSnapshots(existing,season);
  const archive = appendLineObservations(existing,rows);
  verifyLineSnapshots(archive,season);
  onArchive?.(existing,archive);
  if (!isDeepStrictEqual(archive,previous)) await io.writeText(file,JSON.stringify(archive) + '\n');
  const totals = latestTotals(archive);
  if (!isDeepStrictEqual(totals,await io.readJson(projectedFile))) await io.writeText(projectedFile,JSON.stringify(totals) + '\n');
  return archive;
}

export async function verifyStoredLineObservations(dataDir,season) {
  const folder = join(dataDir,'nba-line-snapshots');
  const saved = await read(join(folder,season + '.json'));
  verifyLineSnapshots(saved,season);
  if (!isDeepStrictEqual(latestTotals(saved),await read(join(folder,season + '-totals.json')))) {
    throw new Error('盤口快照與最後觀測總分線不一致');
  }
}

export async function importTaiwanLines(dataDir,jsonl) {
  const dates = new Set(), inputs = [], observations = [];
  for (const line of (await readFile(jsonl,'utf8')).split('\n').filter(line => line.trim())) {
    const row = JSON.parse(line);
    if (row.type === 'request') continue;
    if (row.type !== 'observation' || row.channel !== 'taiwan-official' || row.kind !== 'taiwan' ||
        !validChannel(row) || !validMarket(row.market,row) || !canonicalTime(row.start) ||
        !canonicalTime(row.observedAt) || row.observedAt >= row.start || !/^\d+\.\d+$/.test(row.eventCode ?? '') ||
        ![row.away,row.home].every(name => typeof name === 'string' && name.trim())) throw new Error('箱內觀測格式不符');
    inputs.push(row);
    dates.add(day(row.start));
  }
  const schedule = new Map();
  const add = (id,start,away,home) => {
    const fixture = {id,start,away:{key:away},home:{key:home}};
    if (validIdentity({...fixture,away,home})) schedule.set(id,fixture);
  };
  for (const date of dates) {
    const season = footballSeason(date + 'T12:00:00+08:00');
    const archive = await read(join(dataDir,'nba-tipoff',season + '.json'));
    for (const [id,g] of Object.entries(archive?.games ?? {})) add(id,new Date(g.start).toISOString(),...g.teams);
    for (const file of ['today.json',join('daily',shift(date,-1) + '.json'),join('daily',date + '.json')]) {
      const data = await read(join(dataDir,file));
      for (const g of data?.leagues?.find(row => row.id === 'nba')?.games ?? []) {
        if (g.espnId) add(String(g.espnId),new Date(g.start).toISOString(),g.away.key,g.home.key);
      }
    }
  }
  // 先檢查所有場次，再寫檔。有兩場同時符合、主客相反或相差超過 15 分鐘時要求人工核對。
  for (const {type,eventCode,...input} of inputs) {
    const matches = [...schedule.values()].filter(game => Math.abs(Date.parse(game.start)-Date.parse(input.start)) <= 15*60000 &&
      matchOdds(game,[input],'nba','taiwan')?.reversed === false);
    if (matches.length !== 1) throw new Error('找不到明確的賽程：' + eventCode);
    const {id,start,away,home} = matches[0];
    if (input.observedAt >= start) throw new Error('觀測晚於賽程開賽時間：' + eventCode);
    observations.push({...input,id,start,away:away.key,home:home.key});
  }
  for (const [season,rows] of Map.groupBy(observations,row => footballSeason(row.start))) {
    await storeLineObservations(dataDir,season,rows);
  }
  return {observations:observations.length,games:new Set(observations.map(row => row.id)).size};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command,file] = process.argv.slice(2);
  if (command !== '--import' || !file) throw new Error('用法：node nba-line-snapshots.mjs --import <箱內 JSONL>');
  const dataDir = process.env.PHASE1_DATA_DIR ?? fileURLToPath(new URL('../data',import.meta.url));
  console.log(JSON.stringify(await importTaiwanLines(dataDir,file)));
}
