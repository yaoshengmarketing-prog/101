import { join } from 'node:path';
import { day } from './sports.mjs';
import { diskFiles } from './lottery-file-store.mjs';

const leagues = new Map([
  ['國家冰球聯盟','nhl'], ['國家冰上曲棍球聯盟','nhl'], ['NHL','nhl'],
  ['大陸冰球聯盟','khl'], ['大陸冰上曲棍球聯盟','khl'], ['KHL','khl']
]);
const trim = value => String(value ?? '').trim();
const number = value => /^[+-]?\d+(?:\.\d+)?$/.test(trim(value)) ? Number(value) : null;
const selections = {
  moneyline:{'1':'home','2':'draw','3':'away'},
  spread:{1711:'home',1712:'draw',1713:'away'},
  total:{12:'over',13:'under'}
};

function extraTotal(name) {
  const label = trim(name).replace(/[\s\[\]［］]/g,'');
  const match = /^(主隊大小|客隊大小|第[1１一]節(?:總分)?大小)(\d+(?:\.\d+)?)?$/.exec(label);
  if (!match) return null;
  const kind = match[1] === '主隊大小' ? 'homeTotal' : match[1] === '客隊大小' ? 'awayTotal' : 'firstPeriodTotal';
  return {kind,line:number(match[2])};
}

function regulationMarkets(rows) {
  const markets = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.ismainline !== true) continue;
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
      const side = selections[kind]?.[trim(selection?.externalreference)];
      if (!side || selection.istradable === false || selection.idfoselectionsuspensiontype) continue;
      const up = number(selection.currentpriceup), down = number(selection.currentpricedown);
      const price = number(selection.price) ?? (up !== null && up >= 0 && down > 0 ? 1 + up/down : null);
      if (Number.isFinite(price) && price > 1) prices[side] = Number(price.toFixed(4));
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
    const league = leagues.get(trim(row?.tournamentname));
    const code = trim(row?.listcode), start = Date.parse(row?.tsstart), stamp = Date.parse(row?.lastObservedAt);
    const away = trim(row?.participantname_away), home = trim(row?.participantname_home);
    if (row?.idfosporttype !== 'HKY' || !league || !/^\d{4}$/.test(code) || !Number.isFinite(start) ||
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
  const [{code,stamp,row}] = matches;
  return {code, availability:row.istradable && game.status === 'scheduled' ? 'open' : 'closed',
    updatedAt:new Date(stamp).toISOString(), markets:regulationMarkets(row.markets)};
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
