import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lotteryLeague } from './lottery-leagues.mjs';
import { lotteryNumber, lotteryPrice, lotterySide } from './lottery-markets.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const load = file => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
};
export const teamKey = value => String(value ?? '').normalize('NFKC').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const cbaChecked = {
  '29118':['Jiangsu Dragons'],
  '29135':['Qingdao Eagles'],
  '29132':['Shanxi Loongs'],
  '29130':['Shandong Kirin'],
  '29139':['Guangzhou Loong Lions'],
  '29125':['Shanghai Sharks'],
  '29127':['Sichuan Blue Whales'],
  '29115':['Beijing Ducks'],
  '29117':['Xinjiang Flying Tigers'],
  '100074683':['Ningbo Rockets'],
  '29138':['Tianjin Pioneers'],
};

export function teamNameIndex(dataDir) {
  const local = name => {
    const p = path.join(dataDir, name);
    return fs.existsSync(p) ? load(p) : load(path.join(here, '../data', name));
  };
  const catalog = local('team-names.json');
  const extra = local('odds-team-aliases.json');
  const english = load(path.join(here, 'lottery-football-teams.json'));
  const maps = {football:new Map(), nba:new Map(), nhl:new Map(), cba:new Map()};
  const add = (map, id, names) => {
    if (!map.has(String(id))) map.set(String(id), new Set());
    for (const n of names.flat()) if (typeof n === 'string' && teamKey(n)) map.get(String(id)).add(teamKey(n));
  };
  for (const sport of ['football','nba','nhl']) {
    for (const [id, row] of Object.entries(catalog[sport] ?? {})) {
      add(maps[sport], id, [row.english,row.sourceName,row.taiwan,row.short,...(row.aliases ?? [])]);
    }
  }
  for (const [name,id] of Object.entries(english)) add(maps.football,id,[name]);
  for (const [name,id] of Object.entries(extra.taiwan ?? {})) add(maps.football,id,[name]);
  for (const [id,row] of Object.entries(extra.footballByEspnId ?? {})) add(maps.football,id,row.aliases ?? []);
  for (const [id,names] of Object.entries(cbaChecked)) add(maps.cba,id,names);
  const ambiguous = new Set(Object.keys(extra.ambiguousFootball ?? {}).map(teamKey));

  return function namesFor(sport, league, team) {
    const result = new Set([team?.name,team?.english,team?.sourceName].map(teamKey).filter(Boolean));
    const kind = sport === 'hockey' ? 'nhl' : sport === 'basketball' ? (league === 'nba' ? 'nba' : league === 'cba' ? 'cba' : '') : 'football';
    const map = maps[kind];
    const id = sport === 'football' ? team?.id : team?.key;
    if (map && id != null) for (const n of map.get(String(id)) ?? []) result.add(n);
    if (map && id == null) {
      const found = [...map.values()].filter(set => set.has(teamKey(team?.name)));
      if (found.length === 1) for (const n of found[0]) result.add(n);
    }
    if (sport === 'football') for (const n of ambiguous) result.delete(n);
    return result;
  };
}

export function rawTeamOrientation(game, row, awayNames, homeNames, league = game.leagueId) {
  if (row.idfoeventtype && row.idfoeventtype !== 'MATCH') return null;
  const a = teamKey(row.participantname_away), h = teamKey(row.participantname_home);
  if (!a || !h || a === h) return null;
  const direct = awayNames.has(a) && homeNames.has(h);
  const reverse = awayNames.has(h) && homeNames.has(a);
  if (direct === reverse) return null;
  const known = lotteryLeague(String(row.tournamentname ?? '').trim());
  // 相同文字的聯賽名稱可能屬於不同球種；已知聯賽只限制足球。
  if (row.idfosporttype === 'FBL' && known && league && known !== league) return null;
  return {reversed:reverse};
}

export function rawFootballMarket(row, reversed = false) {
  const teams = {away:String(row.participantname_away ?? '').trim(),home:String(row.participantname_home ?? '').trim()};
  const result = {}, seen = new Set();
  const flip = side => reversed && (side === 'away' || side === 'home') ? (side === 'away' ? 'home' : 'away') : side;
  for (const market of row.markets ?? []) {
    if (!market || market.ismainline === false || market.is4inrunning) continue;
    const ref = String(market.externalreference ?? '').trim();
    const name = String(market.name ?? '').trim();
    const h = /^14\/hcp=(\d+):(\d+)$/.exec(ref);
    const t = /^18\/total=(\d+(?:\.\d+)?)$/.exec(ref);
    const kind = h && /^(?:讓分|Handicap 3w)(?:\s|$)/.test(name) ? 'spread'
      : t && /^(?:\[總分\])?(?:大小|Total)(?:\s|$)/.test(name) ? 'total'
      : (ref === '1' && /^(?:不讓分|1x2)$/i.test(name)) ? 'moneyline' : null;
    if (!kind || seen.has(kind)) continue;
    seen.add(kind);
    const prices = {};
    for (const s of market.selections ?? []) {
      let side = lotterySide(s, ref.split('/')[0], kind === 'total', teams);
      if (!side) continue;
      const p = lotteryPrice(s);
      if (p && p > 1) prices[flip(side)] = p;
    }
    if (kind === 'spread') {
      const spread = Number(h[1]) - Number(h[2]);
      result.spread = reversed && spread !== 0 ? -spread : spread;
      if (Object.keys(prices).length) result.spreadPrice = prices;
    } else if (kind === 'total') {
      const total = lotteryNumber(t[1]);
      if (total > 0) { result.total = total; result.totalPrice = prices; }
    } else if (Object.keys(prices).length) result.moneyline = prices;
  }
  return Object.keys(result).length ? result : null;
}
