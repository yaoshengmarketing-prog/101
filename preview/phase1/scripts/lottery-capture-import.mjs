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
const taipei = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' });
const successStatus = http => Number.isInteger(http) && http >= 200 && http < 300;
const isEvent = row => Boolean(trim(row?.idfoevent));
const isHtml = call => /^text\/html\b/i.test(call?.responseType ?? '');

function eventDate(value) {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d\d:?\d\d)$/i.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? taipei.format(time) : null;
}

function listRows(payload) {
  const data = payload?.data;
  return Array.isArray(data) ? data : Array.isArray(data?.events) ? data.events : null;
}

function marketGroupOf(payload) {
  const { data } = payload ?? {};
  if (Array.isArray(data?.events) && (trim(data.idfwmarketgroup) || trim(data.name))) {
    return { id: data.idfwmarketgroup, name: data.name };
  }
}

function getPayload(call) {
  if (call?.kind !== 'get' || !successStatus(call.status) || call.truncated ||
      isHtml(call) || typeof call.body !== 'string') return;
  try { return JSON.parse(call.body); } catch {}
}

function recoverList(entry, call, body) {
  const http = call?.status ?? entry.http;
  if (!successStatus(http) || entry.status === 'blocked' || entry.payload?.errorType ||
      isHtml(call)) return { days: [], partial: true };
  const payload = listRows(entry.payload)?.some(isEvent) ? entry.payload : body;
  const rows = listRows(payload);
  if (!rows?.some(isEvent) || payload.errorType) return { days: [], partial: true };

  const groups = new Map(), tokens = [];
  let partial = false;
  for (const row of rows) {
    if (row?.idfoevent === '_TOKEN_') {
      tokens.push(row);
      continue;
    }
    const date = eventDate(row?.tsstart);
    const sport = row?.idfosporttype;
    if (!isEvent(row) || !date || !sportCode(sport)) {
      partial = true;
      continue;
    }
    const key = date + '/' + sport;
    if (!groups.has(key)) groups.set(key, { date, sport, rows: [] });
    groups.get(key).rows.push(row);
  }
  const marketGroup = entry.marketGroup ?? marketGroupOf(payload) ?? marketGroupOf(body);
  const days = [...groups.values()].map(({ date, sport, rows }) => ({
    ...entry, date, sport, http, marketGroup, source: entry.source ?? call?.kind,
    observedAt: entry.observedAt ?? call?.respondedAt, payload: { data: [...rows, ...tokens], version: payload.version }
  }));
  return { days, partial: partial || !days.length };
}

function recoverLists(days, calls, unclassified, issues) {
  const callsById = new Map(calls.filter(call => Number.isInteger(call?.id)).map(call => [call.id, call]));
  const seen = new Set(days.filter(entry => successStatus(entry?.http) && entry.status !== 'blocked' &&
    !entry.payload?.errorType && listRows(entry.payload)).map(entry => entry.callId));
  const recovered = [], unresolved = [];
  for (const entry of unclassified) {
    const call = callsById.get(entry.callId);
    const result = recoverList(entry, call, getPayload(call));
    recovered.push(...result.days);
    if (result.days.length && call) seen.add(call.id);
    if (result.partial) unresolved.push(entry.reason);
  }
  if (unresolved.length) {
    issues.add(unresolved.length + ' 筆未分類清單保留於擷取檔（' + [...new Set(unresolved)].join('、') + '）');
  }
  for (const call of callsById.values()) {
    if (seen.has(call.id)) continue;
    const body = getPayload(call);
    if (!listRows(body)?.some(isEvent)) continue;
    const result = recoverList({ callId: call.id }, call, body);
    recovered.push(...result.days);
    if (result.partial) issues.add('讀取 #' + call.id + ' 有賽事缺少日期、球種或識別碼');
  }
  return recovered;
}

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
function provenanceOf({ source, callId, pushId, marketGroup }) {
  return source === undefined ? undefined : { source, callId, pushId, marketGroup };
}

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
  let recovered = [];
  if (schema === 3) {
    const { calls, unclassified } = input;
    if (!Array.isArray(calls) || !Array.isArray(unclassified) ||
        unclassified.some(entry => !object(entry) || !trim(entry.reason)))
      throw new Error('瀏覽器擷取檔第 3 版診斷欄位無效');
    recovered = recoverLists(days, calls, unclassified, issues);
    if (input.limits?.omitted > 0) issues.add('部分擷取資料已超過容量上限');
  }
  function responseTime(entry) {
    if (entry.observedAt === undefined) return capturedAt;
    const stamp = captureTime(entry.observedAt, maxAgeMinutes, now);
    if (stamp < capturedAt) throw new Error('回應的 observedAt 早於擷取批次的 capturedAt');
    return stamp;
  }

  for (const [index, entry] of [...days, ...recovered].entries()) {
    if (!object(entry) || !validDate(entry.date) || entry.sport !== 'ALL' && !sportCode(entry.sport))
      throw new Error('capture 每日清單的日期或球種無效');
    const { date, sport, payload, http } = entry;
    const label = date + ' ' + sport;
    if (payload?.errorType === 'CONTENT_NOT_FOUND' && [200, 404].includes(http)) {
      available.add(label);
      continue;
    }
    const success = schema === 3 ? successStatus(http) : http === 200;
    const rows = schema === 3 ? listRows(payload) : payload?.data;
    if (entry.status === 'blocked' || !success || payload?.errorType || !Array.isArray(rows)) {
      issues.add(label + ' 清單未取得' + (Number.isInteger(http) ? '（HTTP ' + http + '）' : ''));
      continue;
    }
    const observedAt = responseTime(entry);
    const classified = index < days.length;
    const priority = (sport === 'ALL' ? 0 : 2) + (classified ? 1 : 0);
    const provenance = provenanceOf({ ...entry, marketGroup: entry.marketGroup ?? marketGroupOf(payload) });
    if (rows.some(row => row?.idfoevent === '_TOKEN_')) truncated.push(entry);
    else if (classified && !entry.listIncomplete && !provenance?.marketGroup) available.add(label);
    for (const row of rows) {
      if (row?.idfoevent === '_TOKEN_') continue;
      const startDate = schema === 3 ? eventDate(row?.tsstart) : null;
      if (!sportCode(row?.idfosporttype) || !isEvent(row) ||
          !startDate && sport !== 'ALL' && sport !== row.idfosporttype) {
        issues.add(label + ' 有賽事的球種或識別碼不符');
        continue;
      }
      sports.add(row.idfosporttype);
      const key = eventKey(row);
      const previous = observed.get(key);
      if (previous && (previous.observedAt > observedAt ||
          previous.observedAt === observedAt && previous.priority > priority)) continue;
      const gameDate = startDate ?? (Number.isFinite(Date.parse(row.tsstart)) ? day(row.tsstart) : date);
      observed.set(key, { row, date: gameDate, observedAt, priority, provenance });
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
    const date = (schema === 3 ? eventDate(detail.tsstart) : null) ?? day(detail.tsstart);
    observed.set(key, { row: { ...prior?.row, ...detail, markets: merged }, date, observedAt,
      provenance: provenanceOf(entry) ?? prior?.provenance });
  }
  const games = [...observed.values()].map(({ row, date, observedAt, provenance }) => ({
    ...row, ...provenance, observedAt, date,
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
