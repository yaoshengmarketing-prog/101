import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { day } from './sports.mjs';

const knownSports = ['FBL', 'BKB', 'UFB', 'HKY', 'TNS', 'HBL', 'RBU', 'VBL', 'BAD', 'GLF'];
const sportCode = value => typeof value === 'string' && /^[A-Z][A-Z0-9]*$/.test(value) && value !== 'ALL';
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const trim = value => typeof value === 'string' ? value.trim() : '';
const numeric = value => /^[+-]?\d+(?:\.\d+)?$/.test(String(value ?? '').trim()) && Number.isFinite(Number(value)) ?
  Number(value) : null;
const boolean = value => typeof value === 'boolean' ? value : null;

export function validDate(date) {
  return typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) &&
    day(date + 'T12:00:00+08:00') === date;
}

export function captureTime(value, maxAgeMinutes, now) {
  const time = Date.parse(value);
  if (typeof value !== 'string' || !/(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(time) || time > now)
    throw new Error('盤口擷取時間無效（capturedAt 須含時區且不得晚於現在）');
  if (now - time > maxAgeMinutes * 60_000) {
    throw new Error('capture 已超過 ' + maxAgeMinutes + ' 分鐘。離線匯入歷史檔可調高 --max-age-minutes');
  }
  return new Date(time).toISOString();
}

const eventKey = row => JSON.stringify([row.idfosporttype, row.idfoevent]);
const marketKey = row => trim(row.idfomarket) || JSON.stringify([row.externalreference, row.name]);

export function readBrowserCapture(input, maxAgeMinutes, now) {
  const { schema, via, stopped, days, details, taipeiToday } = input;
  const capturedAt = captureTime(input.capturedAt, maxAgeMinutes, now);
  if (!validDate(taipeiToday) || day(capturedAt) !== taipeiToday || !Array.isArray(days) || !object(details) ||
      stopped !== null && typeof stopped !== 'string') throw new Error('瀏覽器擷取檔欄位無效');

  const observed = new Map();
  const available = new Set();
  const sports = new Set(knownSports);
  const truncated = [];
  const issues = new Set(stopped ? [stopped] : []);
  if (schema === 3) {
    const { calls, unclassified } = input;
    if (!Array.isArray(calls) || !Array.isArray(unclassified) ||
        unclassified.some(entry => !object(entry) || !trim(entry.reason)))
      throw new Error('瀏覽器擷取檔第 3 版診斷欄位無效');
    if (unclassified.length) {
      const reasons = [...new Set(unclassified.map(entry => entry.reason))];
      issues.add(unclassified.length + ' 筆未分類清單保留於擷取檔（' + reasons.join('、') + '）');
    }
    if (input.limits?.omitted > 0) issues.add('部分擷取資料已超過容量上限');
  }
  function responseTime(entry) {
    if (entry.observedAt === undefined) return capturedAt;
    const stamp = captureTime(entry.observedAt, maxAgeMinutes, now);
    if (stamp < capturedAt) throw new Error('回應的 observedAt 早於擷取批次的 capturedAt');
    return stamp;
  }

  for (const entry of days) {
    if (!object(entry) || !validDate(entry.date) || entry.sport !== 'ALL' && !sportCode(entry.sport))
      throw new Error('capture 每日清單的日期或球種無效');
    const { date, sport, payload, http } = entry;
    const label = date + ' ' + sport;
    if (payload?.errorType === 'CONTENT_NOT_FOUND' && [200, 404].includes(http)) {
      available.add(label);
      continue;
    }
    const success = schema === 3 ? Number.isInteger(http) && http >= 200 && http < 300 : http === 200;
    if (entry.status === 'blocked' || !success || payload?.errorType || !Array.isArray(payload?.data)) {
      issues.add(label + ' 清單未取得' + (Number.isInteger(http) ? '（HTTP ' + http + '）' : ''));
      continue;
    }
    const observedAt = responseTime(entry);
    if (payload.data.some(row => row?.idfoevent === '_TOKEN_')) truncated.push(entry);
    else available.add(label);
    for (const row of payload.data) {
      if (row?.idfoevent === '_TOKEN_') continue;
      if (!sportCode(row?.idfosporttype) || !trim(row?.idfoevent) || sport !== 'ALL' && sport !== row.idfosporttype) {
        issues.add(label + ' 有賽事的球種或識別碼不符');
        continue;
      }
      sports.add(row.idfosporttype);
      const key = eventKey(row);
      const previous = observed.get(key);
      if (previous && (previous.observedAt > observedAt ||
          previous.observedAt === observedAt && previous.specific && sport === 'ALL')) continue;
      observed.set(key, { row, date, observedAt, specific: sport !== 'ALL' });
    }
  }
  for (const { date, sport } of truncated) {
    if (sport !== 'ALL' || [...sports].some(code => !available.has(date + ' ' + code))) {
      issues.add(date + ' ' + sport + ' 清單含 _TOKEN_，回退未完整');
    }
  }
  for (const [id, entry] of Object.entries(details)) {
    const payload = entry?.payload ?? entry;
    if (payload?.errorType === 'CONTENT_NOT_FOUND') continue;
    const detail = payload?.data;
    if (!sportCode(detail?.idfosporttype) || detail.idfoevent !== id || !Array.isArray(detail.markets) ||
        !Number.isFinite(Date.parse(detail.tsstart))) {
      issues.add(id + ' 單場詳情欄位不符');
      continue;
    }
    const key = eventKey(detail);
    const prior = observed.get(key);
    const observedAt = responseTime(entry);
    if (prior && Date.parse(prior.row.tsstart) !== Date.parse(detail.tsstart)) {
      issues.add(id + ' 單場詳情與清單開賽時間不符');
      continue;
    }
    if (prior && prior.observedAt > observedAt) continue;
    const markets = detail.markets.filter(object);
    // 同一觀測時間的舊版清單與詳情可以補齊。新版有時間差時保留最新回應的盤口。
    const priorMarkets = Array.isArray(prior?.row.markets) ? prior.row.markets.filter(object) : [];
    const merged = prior?.observedAt === observedAt
      ? [...new Map([...priorMarkets, ...markets].map(market => [marketKey(market), market])).values()]
      : markets;
    observed.set(key, { row: { ...prior?.row, ...detail, markets: merged }, date: day(detail.tsstart), observedAt });
  }
  const games = [...observed.values()].map(({ row, date, observedAt }) => ({
    ...row, observedAt,
    date: Number.isFinite(Date.parse(row.tsstart)) ? day(row.tsstart) : date,
    markets: Array.isArray(row.markets) ? row.markets.filter(object) : []
  }));
  return { date: taipeiToday, capturedAt, games, via, incomplete: [...issues].join('；') || null };
}

function referenceLine(reference) {
  const attributes = new URLSearchParams(reference.split('/')[1]?.replaceAll('|', '&'));
  const handicap = attributes.get('hcp');
  const score = /^([0-9]+):([0-9]+)$/.exec(handicap);
  return score ? Number(score[1]) - Number(score[2]) : numeric(handicap) ?? numeric(attributes.get('total'));
}

function selectionPrice(selection) {
  const up = numeric(selection.currentpriceup), down = numeric(selection.currentpricedown);
  if (up === null || up < 0 || !(down > 0)) return null;
  const price = Number((1 + up / down).toFixed(4));
  return Number.isFinite(price) ? price : null;
}

function compactMarket(market) {
  const externalreference = trim(market.externalreference);
  const selections = Array.isArray(market.selections) ? market.selections.filter(object) : [];
  return {
    idfomarket: trim(market.idfomarket) || null,
    externalreference,
    name: trim(market.name),
    ismainline: boolean(market.ismainline),
    istradable: boolean(market.istradable),
    line: referenceLine(externalreference) ?? numeric(market.line) ??
      numeric(selections[0]?.currenthandicap) ?? numeric(selections[0]?.line),
    selections: selections.map(selection => ({
      name: trim(selection.name),
      externalreference: trim(selection.externalreference),
      price: selectionPrice(selection),
      line: numeric(selection.currenthandicap) ?? numeric(selection.line),
      istradable: boolean(selection.istradable) ??
        (selection.idfoselectionsuspensiontype ? false : boolean(market.istradable))
    }))
  };
}

function compactEvent(row) {
  return {
    idfosporttype: row.idfosporttype,
    tournamentname: trim(row.tournamentname),
    listcode: trim(row.listcode) || null,
    idfoevent: row.idfoevent,
    idfoeventtype: trim(row.idfoeventtype) || null,
    tsstart: row.tsstart ?? null,
    name: trim(row.name),
    participantname_away: trim(row.participantname_away),
    participantname_home: trim(row.participantname_home),
    istradable: boolean(row.istradable),
    markets: row.markets.map(compactMarket)
  };
}

export const lotteryRawFile = (dataDir, date) => join(dataDir, 'lottery-raw', date + '.json');

export async function storeRawLotteryGames(dataDir, rows) {
  const files = [];
  for (const [date, games] of Map.groupBy(rows, row => row.date)) {
    const file = lotteryRawFile(dataDir, date);
    let previous;
    try { previous = JSON.parse(await readFile(file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (previous && (previous.schema !== 1 || previous.date !== date || !Array.isArray(previous.games)))
      throw new Error('原始盤口快照格式無效：' + file);
    const saved = new Map((previous?.games ?? []).map(row => [eventKey(row), row]));
    for (const row of games) {
      const stamp = row.observedAt;
      const key = eventKey(row);
      const prior = saved.get(key);
      const firstObservedAt = prior && prior.firstObservedAt < stamp ? prior.firstObservedAt : stamp;
      if (prior && prior.lastObservedAt >= stamp) {
        saved.set(key, { ...prior, firstObservedAt });
      } else {
        saved.set(key, { ...compactEvent(row), firstObservedAt, lastObservedAt: stamp });
      }
    }
    const snapshot = { schema: 1, date, games: [...saved.values()].sort((a, b) => eventKey(a).localeCompare(eventKey(b))) };
    if (!isDeepStrictEqual(previous, snapshot)) {
      await mkdir(dirname(file), { recursive: true });
      const temporary = file + '.' + process.pid + '.tmp';
      await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n');
      await rename(temporary, file);
    }
    files.push(file);
  }
  return files;
}
