import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { day } from './sports.mjs';
import { diskFiles } from './lottery-file-store.mjs';
import { teamKey } from './hockey.mjs';

import { lotteryLeague } from './lottery-leagues.mjs';
import { lotteryNumber as number, lotteryPrice, lotterySide } from './lottery-markets.mjs';

const trim = value => String(value ?? '').trim();

function extraTotal(name) {
  const label = trim(name).replace(/[\s\[\]［］]/g,'');
  const match = /^(主隊大小|客隊大小|第[1１一]節(?:總分)?大小)(\d+(?:\.\d+)?)?$/.exec(label);
  if (!match) return null;
  const kind = match[1] === '主隊大小' ? 'homeTotal' : match[1] === '客隊大小' ? 'awayTotal' : 'firstPeriodTotal';
  return {kind,line:number(match[2])};
}

function regulationMarkets(rows, teams) {
  const markets = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.ismainline !== true || row.is4inrunning) continue;
    const [code,query] = trim(row.externalreference).split('/');
    const extra = extraTotal(row.name);
    const kind = extra?.kind ?? ({1:'moneyline',14:'spread',18:'total'})[code];
    if (!kind) continue;
    const params = new URLSearchParams(query?.replaceAll('|','&'));
    const [home,away] = params.get('hcp')?.split(':').map(number) ?? [];
    const total = number(params.get('total'));
    if (extra && total !== null && extra.line !== null && total !== extra.line) continue;
    const line = extra ? total ?? extra.line : kind === 'spread' && Number.isInteger(home) && Number.isInteger(away) ? home-away :
      kind === 'total' ? number(params.get('total')) : null;
    if (kind !== 'moneyline' && !Number.isFinite(line)) continue;
    const prices = {};
    if (row.istradable !== false) for (const selection of Array.isArray(row.selections) ? row.selections : []) {
      const side = lotterySide(selection, code, kind === 'total' || Boolean(extra), teams);
      if (!side || selection.istradable === false || selection.idfoselectionsuspensiontype) continue;
      const price = lotteryPrice(selection);
      if (price) prices[side] = Number(price.toFixed(4));
    }
    if (line === null && !Object.keys(prices).length) continue;
    markets.set(kind, markets.has(kind) ? null : {line,prices});
  }
  return Object.fromEntries([...markets].filter(([,market]) => market));
}

function captureRows(capture, dates, now) {
  const stamp = Date.parse(capture?.capturedAt);
  if (capture?.schema !== 2 || !Array.isArray(capture.days) || !Number.isFinite(stamp) ||
      stamp > now || now-stamp > 30*60_000) return [];
  const rows = new Map();
  for (const entry of capture.days) {
    if (!dates.includes(entry?.date) || !['ALL','HKY'].includes(entry.sport) ||
        entry.http !== 200 || entry.status === 'blocked' || entry.payload?.errorType ||
        !Array.isArray(entry.payload?.data)) continue;
    for (const row of entry.payload.data) {
      if (row?.idfosporttype !== 'HKY' || !row.idfoevent || row.idfoevent === '_TOKEN_') continue;
      const key = entry.date + '/' + row.idfoevent;
      if (entry.sport === 'ALL' && rows.get(key)?.sport === 'HKY') continue;
      const detailEntry = capture.details?.[row.idfoevent];
      const detail = detailEntry?.payload?.data ?? detailEntry?.data;
      const markets = new Map();
      const merge = list => {
        for (const item of Array.isArray(list) ? list : []) {
          if (item && typeof item === 'object') markets.set(item.idfomarket || item.externalreference,item);
        }
      };
      merge(row.markets);
      if (detail?.idfoevent === row.idfoevent && detail.idfosporttype === 'HKY' &&
          Date.parse(detail.tsstart) === Date.parse(row.tsstart)) merge(detail.markets);
      rows.set(key,{date:entry.date,sport:entry.sport,row:{...row,markets:[...markets.values()],lastObservedAt:capture.capturedAt}});
    }
  }
  return [...rows.values()];
}

export function hockeyLotteryIndex({capture,raw = [],dates,now}) {
  const index = new Map();
  const append = (row,date) => {
    const league = lotteryLeague(row?.tournamentname);
    const code = trim(row?.listcode), start = Date.parse(row?.tsstart), stamp = Date.parse(row?.lastObservedAt);
    const away = trim(row?.participantname_away), home = trim(row?.participantname_home);
    if (row?.idfosporttype !== 'HKY' || !['nhl','khl'].includes(league) || !/^\d{4}$/.test(code) || !Number.isFinite(start) ||
        day(start) !== date || !away || !home || !Number.isFinite(stamp) || stamp > now ||
        typeof row.istradable !== 'boolean') return;
    const key = date + '/' + code;
    const entries = index.get(key) ?? new Map();
    const event = trim(row.idfoevent) || [league,start,away,home].join('/');
    const previous = entries.get(event);
    if (!previous || stamp >= previous.stamp) {
      entries.set(event,{league,start,away,home,code,stamp,row});
      index.set(key,entries);
    }
  };
  for (const {row,date} of captureRows(capture,dates,now)) append(row,date);
  for (const file of raw) {
    if (file?.schema !== 1 || !dates.includes(file.date) || !Array.isArray(file.games)) continue;
    for (const row of file.games) append(row,file.date);
  }
  return index;
}

export function hockeyLotteryMarket(index, game, league, teamKey) {
  const date = day(game.start);
  const matches = [...index].filter(([key]) => key.startsWith(date + '/')).flatMap(([,entries]) => {
    if (entries.size !== 1) return [];
    const [entry] = entries.values();
    return entry.league === league && teamKey(entry.away) === game.teams[0] && teamKey(entry.home) === game.teams[1] &&
      Math.abs(entry.start - Date.parse(game.start)) <= 15*60_000 ? [entry] : [];
  });
  if (matches.length !== 1) return null;
  const [{code,stamp,row,away,home}] = matches;
  return {code, availability:row.istradable && game.status === 'scheduled' ? 'open' : 'closed',
    updatedAt:new Date(stamp).toISOString(), markets:regulationMarkets(row.markets,{away,home})};
}

export async function loadHockeyLottery(dataDir, dates, now, captureFile, io = diskFiles) {
  const read = async file => {
    try { return await io.readJson(file); }
    catch (error) { if (error.code !== 'ENOENT') console.warn('冰球運彩資料無法讀取：' + error.message); return null; }
  };
  const [capture,raw] = await Promise.all([
    read(captureFile ?? join(dataDir,'capture.json')),
    Promise.all(dates.map(date => read(join(dataDir,'lottery-raw',date + '.json'))))
  ]);
  return hockeyLotteryIndex({capture,raw,dates,now});
}

export function pairScoreboardHockey(row, games) {
  const away = teamKey(row.away), home = teamKey(row.home);
  if (!away || !home || away === home) return {reason:'戰情室隊名無唯一的 NHL 隊伍對應'};
  const start = Date.parse(row.start);
  const matches = games.filter(game => /^nhl-\d+$/.test(game.id) && game.status === 'scheduled' &&
    Date.parse(game.start) > Date.parse(row.capturedAt) && day(game.start) === row.date &&
    game.away.key === away && game.home.key === home && Math.abs(Date.parse(game.start) - start) <= 15*60_000);
  if (matches.length === 1) return {game:matches[0]};
  return {reason:matches.length ? '有多筆 NHL 賽程符合主客與開賽時間' : '找不到符合主客與開賽時間的 NHL 賽程'};
}

export function scoreboardHockeyMarket({code,odds,capturedAt}) {
  if (!/^\d{4}$/.test(code)) return null;
  const markets = {};
  for (const [kind,sides] of [['moneyline',['away','home']],['spread',['away','home']],['total',['over','under']]]) {
    const line = kind === 'moneyline' ? null : odds?.[kind];
    const quotes = odds?.[kind === 'moneyline' ? kind : kind + 'Price'];
    const prices = Object.fromEntries(Object.entries(quotes ?? {}).filter(([,price]) => Number.isFinite(price) && price > 1));
    if ((line === null || Number.isFinite(line)) && sides.every(side => Object.hasOwn(prices,side))) {
      markets[kind] = {line,prices,updatedAt:capturedAt};
    }
  }
  return {code,availability:Object.keys(markets).length ? 'open' : 'unknown',updatedAt:capturedAt,markets};
}

export function hockeyLotteryTime(source) {
  if (!source) return NaN;
  const times = [source.updatedAt,...Object.values(source.markets ?? {}).map(row => row.updatedAt)]
    .map(value => Date.parse(value)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : NaN;
}

export function mergeHockeyLottery(previous, incoming) {
  if (!incoming) return previous;
  if (!previous || previous.availability === 'recorded') return incoming;
  if (previous.code !== incoming.code) return previous;
  if (!Object.keys(incoming.markets).length || isDeepStrictEqual(previous,incoming)) return previous;
  const markets = {};
  for (const kind of new Set([...Object.keys(previous.markets),...Object.keys(incoming.markets)])) {
    const old = previous.markets[kind], next = incoming.markets[kind];
    const oldAt = old?.updatedAt ?? previous.updatedAt;
    const nextAt = next?.updatedAt ?? incoming.updatedAt;
    const useNext = next && (!old || Date.parse(nextAt) > Date.parse(oldAt) || !Number.isFinite(Date.parse(oldAt)));
    const updatedAt = useNext ? nextAt : oldAt;
    markets[kind] = {...(useNext ? next : old),...(updatedAt && {updatedAt})};
  }
  const times = new Set(Object.values(markets).map(market => market.updatedAt));
  const [updatedAt] = times;
  const availability = hockeyLotteryTime(incoming) > hockeyLotteryTime(previous) ? incoming.availability : previous.availability;
  return {code:previous.code,availability,...(times.size === 1 && updatedAt && {updatedAt}),markets};
}

export function hockeyScoreboardFile(dataDir,date) {
  return join(dataDir,'hockey-lottery',date + '.json');
}

export function matchesHockeyScoreboard(row,game) {
  const start = Date.parse(game.start);
  return row.teams[0] === game.teams[0] && row.teams[1] === game.teams[1] &&
    Math.abs(Date.parse(row.start) - start) <= 15*60_000 && day(row.start) === day(start);
}

export function savedHockeyScoreboard(rows,game,asOf = Date.now()) {
  const matches = rows.filter(row => matchesHockeyScoreboard(row,game));
  if (matches.length !== 1) return null;
  const [{taiwan}] = matches;
  const observed = hockeyLotteryTime(taiwan);
  return observed <= asOf && observed < Date.parse(game.start) ? taiwan : null;
}

export async function loadHockeyScoreboard(dataDir,dates,io = diskFiles) {
  return (await Promise.all(dates.map(date => io.readJson(hockeyScoreboardFile(dataDir,date)))))
    .flatMap(book => book?.games ?? []);
}

export async function syncHockeyV2Lottery(dataDir,io = diskFiles) {
  const directory = join(dataDir,'hockey-v2','games');
  const names = await readdir(directory).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files = [join(dataDir,'hockey-v2-preview.json'),...names.filter(name => /^nhl-\d+\.json$/.test(name))
    .map(name => join(directory,name))];
  const snapshots = (await Promise.all(files.map(async file => ({file,snapshot:await io.readJson(file)}))))
    .filter(({snapshot}) => /^\d+$/.test(snapshot?.match?.id) && Number.isFinite(Date.parse(snapshot.match.scoreboard?.start)));
  const dates = [...new Set(snapshots.map(({snapshot}) => day(snapshot.match.scoreboard.start)))];
  const [archive,legacy] = await Promise.all([loadHockeyScoreboard(dataDir,dates,io),io.readJson(join(dataDir,'hockey.json'))]);
  const updated = [];
  for (const {file,snapshot} of snapshots) {
    const {id,away,home,scoreboard} = snapshot.match;
    const teams = [teamKey(away?.name),teamKey(home?.name)];
    const current = legacy?.games?.find(game => game.id === 'nhl-' + id && game.away.key === teams[0] &&
      game.home.key === teams[1] && Date.parse(game.start) === Date.parse(scoreboard.start));
    let market = savedHockeyScoreboard(archive,{start:scoreboard.start,teams});
    // 舊冰球頁保存的運彩盤口；只有封存檔完全沒有這場時才使用。
    if (!market && !archive.some(row => matchesHockeyScoreboard(row,{start:scoreboard.start,teams}))) {
      const saved = current?.hockey?.taiwan;
      const observed = hockeyLotteryTime(saved);
      if (saved && /^\d{4}$/.test(saved.code ?? '') && Object.keys(saved.markets ?? {}).length &&
          Number.isFinite(observed) && observed <= Date.now() && observed < Date.parse(scoreboard.start)) {
        market = saved;
      }
    }
    if (!market) continue;
    const previous = snapshot.odds?.taiwan;
    let taiwan = mergeHockeyLottery(market,current?.hockey?.taiwan);
    if (previous?.code === taiwan.code) taiwan = mergeHockeyLottery(previous,taiwan);
    if (scoreboard.status !== '未開賽') taiwan = {...taiwan,availability:'closed'};
    if (isDeepStrictEqual(previous,taiwan)) continue;
    snapshot.odds = {...snapshot.odds,taiwan};
    let targeted = null;
    if (io === diskFiles) {
      const {replaceJsonField} = await import('./json-field.mjs');
      const {readFile} = await import('node:fs/promises');
      targeted = replaceJsonField(await readFile(file,'utf8'),['odds','taiwan'],taiwan);
    }
    await io.writeText(file,targeted ?? (JSON.stringify(snapshot,null,2) + '\n'));
    updated.push(file);
  }
  return updated;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await syncHockeyV2Lottery(process.argv[2] ?? fileURLToPath(new URL('../data/',import.meta.url)));
}
