#!/usr/bin/env node
// 運彩盤只供新版單場頁顯示，不寫入任何統計。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { previewFootballOdds } from '../../../football/scripts/official-odds.mjs';
import { capturedNbaMarket } from './nba-line-snapshots.mjs';
import { lotteryNumber, lotteryPrice, lotterySide } from './lottery-markets.mjs';
import { replaceJsonField, setAdjacentJsonField } from './json-field.mjs';
import { tennisMatches } from './tennis-lottery-match.mjs';
import { teamNameIndex, rawTeamOrientation, rawFootballMarket } from './lottery-team-names.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const defaultDataDir = path.resolve(here, '../data');
const finite = value => typeof value === 'number' && Number.isFinite(value);
const price = value => finite(value) && value > 1;
const clean = value => String(value ?? '').trim();
const time = value => Date.parse(value);
const sameTime = (a, b, hours = 3) => Math.abs(time(a) - time(b)) <= hours * 3600000;
const taipeiDate = value => {
  const t = typeof value === 'number' ? value : time(value);
  return Number.isFinite(t) ? new Date(t + 8 * 3600000).toISOString().slice(0, 10) : '';
};
const datePattern = /^\d{4}-\d{2}-\d{2}\.json$/;
const placeholders = /^(?:未提供|待公布|尚未開盤|暫無資料|[-–—]+)$/;

function pageDate(game) {
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(game.taiwanDate ?? '');
  return m ? [m[1], m[2].padStart(2, '0'), m[3].padStart(2, '0')].join('-') : taipeiDate(game.scoreboard?.start);
}

export function formatLottery(market, sport, first, second) {
  if (!market || typeof market !== 'object') return '';
  const tennis = sport === 'tennis';
  const label = side => (side === 'away' ? first : second) +
    '（' + (tennis ? (side === 'away' ? '甲' : '乙') : (side === 'away' ? '客' : '主')) + '）';
  const unit = tennis ? '局' : sport === 'basketball' ? '分' : '球';
  const main = [], wins = [];
  if (finite(market.spread)) {
    const side = market.spread > 0 ? 'away' : 'home';
    main.push(market.spread === 0 ? '平手' : label(side) + ' -' + Math.abs(market.spread));
  }
  if (finite(market.total) && market.total > 0) main.push('大小 ' + market.total + ' ' + unit);
  for (const side of ['away', 'draw', 'home']) {
    const value = market.moneyline?.[side];
    if (price(value)) wins.push((side === 'draw' ? '和局' : label(side)) + ' ' + value.toFixed(2));
  }
  return [main.join('、'), wins.length ? '獨贏 ' + wins.join('、') : ''].filter(Boolean).join('；');
}

function rawMarket(row, reversed = false) {
  const teams = {away: clean(row.participantname_away), home: clean(row.participantname_home)};
  const result = {};
  const seen = new Set();
  const flip = side => reversed && side === 'away' ? 'home' : reversed && side === 'home' ? 'away' : side;
  for (const market of row.markets ?? []) {
    if (!market || market.ismainline === false || market.is4inrunning) continue;
    const name = clean(market.name);
    const kind = /^(不讓分|Winner)$/i.test(name) ? 'moneyline'
      : /^(\[(總分|總局數)\])?讓分(\s|$)|^Game Handicap(\s|$)/i.test(name) ? 'spread'
      : /^(\[(總分|總局數)\])?大小(\s|$)|^Total Games(\s|$)/i.test(name) ? 'total' : null;
    if (!kind || seen.has(kind)) continue;
    seen.add(kind);
    const code = clean(market.externalreference).split('/')[0];
    const prices = {};
    let homeLine = null;
    for (const selection of market.selections ?? []) {
      const selectionName = clean(selection?.name);
      const handicap = kind === 'spread' ? /\s([+-]?(?:\d+(?:\.\d+)?|\.\d+))$/.exec(selectionName) : null;
      const team = handicap ? selectionName.slice(0, handicap.index).trim() : selectionName;
      let side;
      if (kind === 'total') side = lotterySide(selection, code, true, teams);
      else if (team && team === teams.away && team !== teams.home) side = 'away';
      else if (team && team === teams.home && team !== teams.away) side = 'home';
      else side = lotterySide(selection, code, false, teams);
      if (!side) continue;
      const p = lotteryPrice(selection);
      if (p !== null) prices[flip(side)] = p;
      if (handicap && side === 'home') homeLine = Number(handicap[1]);
      else if (handicap && side === 'away' && homeLine === null) homeLine = -Number(handicap[1]);
    }
    if (kind === 'spread' && homeLine !== null) {
      result.spread = reversed && homeLine !== 0 ? -homeLine : homeLine;
      result.spreadPrice = prices;
    } else if (kind === 'total') {
      const line = lotteryNumber(market.line);
      if (line !== null) { result.total = line; result.totalPrice = prices; }
    } else if (kind === 'moneyline' && Object.keys(prices).length) {
      result.moneyline = prices;
    }
  }
  return Object.keys(result).length ? result : null;
}

export function v2LotteryPlan(dataDir = defaultDataDir, options = {}) {
  dataDir = path.resolve(dataDir);
  const now = options.now ?? Date.now();
  const footballFile = options.footballFile ?? path.resolve(dataDir, '../../../football/official-odds-snapshots.json');
  const cache = new Map();
  function read(file, absolute = false) {
    const full = absolute ? file : path.join(dataDir, file);
    if (!cache.has(full)) {
      try { cache.set(full, JSON.parse(fs.readFileSync(full, 'utf8'))); }
      catch (error) { if (error.code !== 'ENOENT') throw error; cache.set(full, null); }
    }
    return cache.get(full);
  }
  function list(dir, pattern) {
    try { return fs.readdirSync(path.join(dataDir, dir)).filter(name => pattern.test(name)).sort(); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }

  const pages = [];
  for (const sport of ['football', 'basketball', 'tennis']) {
    const files = [
      ...list(sport + '-v2/games', /\.json$/).map(name => sport + '-v2/games/' + name),
      sport + '-v2-preview.json',
    ];
    for (const file of files) {
      const data = read(file);
      const game = sport === 'basketball' ? data?.game : data?.match;
      if (game?.id != null) pages.push({sport, file: path.join(dataDir, file), data, game});
    }
  }

  const wanted = new Set(pages.filter(p => p.sport !== 'tennis').map(p => p.game.leagueId + '/' + p.game.id));
  const days = new Set();
  for (const {game} of pages) {
    const start = time(game.scoreboard?.start);
    const base = Number.isFinite(start) ? start : time(pageDate(game) + 'T12:00:00+08:00');
    if (Number.isFinite(base)) for (const offset of [-1, 0, 1]) days.add(taipeiDate(base + offset * 86400000));
  }

  const saved = new Map();
  const sources = ['today.json'];
  for (const dir of ['daily', 'football-preview']) {
    for (const name of list(dir, datePattern)) if (days.has(name.slice(0, 10))) sources.push(dir + '/' + name);
  }
  for (const file of sources) {
    let text;
    try { text = fs.readFileSync(path.join(dataDir, file), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    const data = JSON.parse(text);
    for (const league of data.leagues ?? []) for (const game of league.games ?? []) {
      const key = league.id + '/' + (game.id ?? game.espnId);
      if (!wanted.has(key) || !game.odds?.taiwan) continue;
      if (!saved.has(key)) saved.set(key, []);
      saved.get(key).push(game);
    }
  }

  const football = read(footballFile, true) ?? {};
  const nba = {};
  for (const name of list('nba-line-snapshots', /^\d{4}\.json$/)) {
    Object.assign(nba, read('nba-line-snapshots/' + name)?.games ?? {});
  }
  const history = new Map();
  for (const name of list('odds-history', /-\d{4}\.json$/)) {
    for (const row of read('odds-history/' + name)?.games ?? []) {
      const key = row.league + '/' + row.id;
      if (wanted.has(key) && row.taiwan) {
        if (!history.has(key)) history.set(key, []);
        history.get(key).push(row);
      }
    }
  }
  let raw;
  const rawRows = () => {
    if (!raw) {
      raw = [];
      for (const name of list('lottery-raw', datePattern)) {
        if (!days.has(name.slice(0, 10))) continue;
        for (const row of read('lottery-raw/' + name)?.games ?? []) {
          if (['TNS', 'BKB', 'FBL'].includes(row.idfosporttype) && (!row.idfoeventtype || row.idfoeventtype === 'MATCH')) raw.push(row);
        }
      }
    }
    return raw;
  };

  let teamIndex;
  const teams = (...args) => (teamIndex ??= teamNameIndex(dataDir))(...args);
  const results = [];
  for (const page of pages) {
    const {sport, data, game} = page;
    const id = String(game.id), league = game.leagueId, key = league + '/' + id;
    const startText = game.scoreboard?.start, start = time(startText);
    const first = sport === 'tennis' ? data.jia?.name ?? '' : game.away?.name ?? '';
    const second = sport === 'tennis' ? data.yi?.name ?? '' : game.home?.name ?? '';
    const candidates = [];
    const add = market => {
      if (!market || !formatLottery(market, sport, first, second)) return;
      if (market.capturedAt) {
        const captured = time(market.capturedAt);
        if (!Number.isFinite(captured) || captured > now || (Number.isFinite(start) && captured >= start)) return;
      }
      candidates.push(market);
    };
    const rawCaptured = row => {
      const captured = time(row.lastObservedAt ?? row.firstObservedAt);
      return Number.isFinite(captured) && captured <= now && captured < time(row.tsstart);
    };
    const addRaw = (matches) => {
      const events = new Set(matches.map(({row}) => String(row.idfoevent ?? (row.tsstart + '/' + row.participantname_away + '/' + row.participantname_home))));
      if (events.size !== 1) return;
      for (const {row, reversed} of matches) {
        const market = rawMarket(row, reversed);
        if (market && sport === 'tennis') {
          const original = reversed ? [row.participantname_home, row.participantname_away] : [row.participantname_away, row.participantname_home];
          const names = {};
          ['jia','yi'].forEach((side,i)=>{
            let name=clean(original[i]);
            if (!/[\u3400-\u9fff]/.test(name)) return;
            name=name.replace(/^(?:[A-Za-z][.．\s-]+)+/,'').replace(/[.．・]/g,'·');
            const site=side==='jia'?first:second;
            const compact=v=>clean(v).replace(/[^\p{L}\p{N}]/gu,'');
            if(name && !compact(name).includes(compact(site))) names[side]=name;
          });
          if(Object.keys(names).length) market.names=names;
        }
        if (market) add({...market, capturedAt: new Date(row.lastObservedAt ?? row.firstObservedAt).toISOString()});
      }
    };

    if (sport === 'tennis') {
      const date = pageDate(game);
      const matches = tennisMatches(data, date, rawRows().filter(rawCaptured))
        .filter(({row}) => !Number.isFinite(start) || sameTime(row.tsstart, startText));
      addRaw(matches);
    } else {
      if (sport === 'football' && football[id]) {
        const market = previewFootballOdds({
          espnId: id, start: startText,
          away: {...game.away, id: String(game.away?.id ?? '')},
          home: {...game.home, id: String(game.home?.id ?? '')},
        }, football, now);
        if (market) add({...market, capturedAt: football[id].capturedAt});
      } else if (sport === 'basketball' && league === 'nba' && Number.isFinite(start)) {
        const target = {espnId: id, start: startText, away: {key: game.away?.key}, home: {key: game.home?.key}};
        for (const channel of ['taiwan-official', 'taiwan-scoreboard']) {
          add(capturedNbaMarket({games: nba}, target, now, channel));
        }
        const aw = teams('basketball', league, game.away), hm = teams('basketball', league, game.home);
        addRaw(rawRows().flatMap(row => {
          if (row.idfosporttype !== 'BKB' || !['美國職籃','NBA - USA','NBA'].includes(clean(row.tournamentname)) ||
              !rawCaptured(row) || !sameTime(row.tsstart, startText, 0.25)) return [];
          const orientation = rawTeamOrientation(game, row, aw, hm, league);
          return orientation ? [{row, reversed:orientation.reversed}] : [];
        }));
      } else if (sport === 'basketball' && Number.isFinite(start)) {
        const aw = teams('basketball', league, game.away), hm = teams('basketball', league, game.home);
        addRaw(rawRows().flatMap(row => {
          if (row.idfosporttype !== 'BKB' || !rawCaptured(row) || !sameTime(row.tsstart, startText, 0.25)) return [];
          const orientation = rawTeamOrientation(game, row, aw, hm, league);
          return orientation ? [{row, reversed:orientation.reversed}] : [];
        }));
      }

      for (const row of saved.get(key) ?? []) {
        if (!sameTime(row.start, startText)) continue;
        const field = sport === 'football' ? 'id' : 'key';
        if (game.away?.[field] == null || game.home?.[field] == null) continue;
        if (String(row.away?.[field]) !== String(game.away[field]) || String(row.home?.[field]) !== String(game.home[field])) continue;
        add(row.odds.taiwan);
      }

      if (sport === 'football' && Number.isFinite(start) && game.away && game.home) {
        // 已保存的官方快照若與本場球隊不符，不以原始資料繞過該錯誤。
        const official = football[id];
        const conflict = official && (String(official.matchedHomeId) !== String(game.home.id) ||
          String(official.matchedAwayId) !== String(game.away.id));
        if (!conflict) {
          const aw = teams('football', league, game.away), hm = teams('football', league, game.home);
          const matches = [];
          for (const row of rawRows()) {
            if (row.idfosporttype !== 'FBL' || !rawCaptured(row) || !sameTime(row.tsstart, startText, 1)) continue;
            const orientation = rawTeamOrientation(game, row, aw, hm, league);
            if (orientation) matches.push({row, reversed:orientation.reversed});
          }
          const events = new Set(matches.map(({row}) => String(row.idfoevent ?? (row.tsstart + '/' + row.participantname_away + '/' + row.participantname_home))));
          if (events.size === 1) for (const {row,reversed} of matches) {
            const market = rawFootballMarket(row,reversed);
            if (market) add({...market,capturedAt:new Date(time(row.lastObservedAt ?? row.firstObservedAt)).toISOString()});
          }
        }
      }

      if (!candidates.length) {
        const rows = (history.get(key) ?? []).filter(row => sameTime(row.start, startText) && (
          sport === 'basketball'
            ? row.away === game.away?.key && row.home === game.home?.key
            : footballHistoryMatches(row, game, read('team-names.json'))
        ));
        for (const row of rows) add(row.taiwan.close ?? row.taiwan.open);
      }
    }

    candidates.sort((x, y) => {
      const a = time(x.capturedAt), b = time(y.capturedAt);
      return (Number.isFinite(b) ? b : -Infinity) === (Number.isFinite(a) ? a : -Infinity)
        ? 0 : (Number.isFinite(b) ? b : -Infinity) > (Number.isFinite(a) ? a : -Infinity) ? 1 : -1;
    });
    const container = sport === 'basketball' ? data.lines : data.odds;
    const previous = sport === 'basketball' ? container?.taiwan?.status : container?.taiwan;
    const source = candidates[0] ?? null;
    let expected = formatLottery(source, sport, first, second);
    // 來源封存移除後，保留同一場已顯示的盤口。
    if (!expected && typeof previous === 'string' && previous.trim() && !placeholders.test(previous.trim())) expected = previous;
    const taiwanNames = sport === 'tennis' && expected
      ? (source ? source.names ?? null : container?.taiwanNames ?? null) : null;
    results.push({sport, file: page.file, data, expected, previous, source, taiwanNames});
  }
  return results;
}

function footballHistoryMatches(row, game, catalog) {
  const names = side => {
    const team = game[side] ?? {};
    const entry = catalog?.football?.[String(team.id)] ?? {};
    return new Set([team.key, team.name, entry.sourceName, entry.english, entry.taiwan]
      .map(v => clean(v).toLowerCase().replace(/[^a-z0-9\u3400-\u9fff]+/g, '')).filter(Boolean));
  };
  const norm = v => clean(v).toLowerCase().replace(/[^a-z0-9\u3400-\u9fff]+/g, '');
  return names('away').has(norm(row.away)) && names('home').has(norm(row.home));
}

export function checkV2Lottery(dataDir = defaultDataDir, options = {}) {
  const errors = [];
  for (const row of v2LotteryPlan(dataDir, options)) {
    const name = path.relative(dataDir, row.file);
    if (row.expected) {
      if (row.previous !== row.expected) errors.push('[運彩盤] ' + name + ' 未顯示已擷取的運彩盤口，應為：' + row.expected);
    } else if (row.previous != null && row.previous !== '') {
      errors.push('[運彩盤] ' + name + ' 沒有運彩盤口時應留空');
    }
  }
  return errors;
}

export async function checkHockeyV2Lottery(dataDir = defaultDataDir) {
  const {syncHockeyV2Lottery} = await import('./hockey-lottery.mjs');
  const changed = await syncHockeyV2Lottery(path.resolve(dataDir), {
    async readJson(file) {
      try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    },
    async writeText() {},
  });
  return changed.map(file => '[運彩盤] ' + path.relative(dataDir, file) + ' 未同步已擷取的冰球運彩盤口');
}

export async function syncV2Lottery(dataDir = defaultDataDir, options = {}) {
  const changed = [];
  for (const row of v2LotteryPlan(dataDir, options)) {
    const {sport, file, data, expected, taiwanNames} = row;
    const field = sport === 'basketball' ? 'lines' : 'odds';
    const before = data[field];
    let container;
    if (sport === 'basketball') {
      const old = before?.taiwan;
      const taiwan = isDeepStrictEqual(old, {status: expected}) ? old : {...(old && typeof old === 'object' ? old : {}), status: expected};
      if (!expected && taiwan.reason) {
        const {reason, ...rest} = taiwan;
        container = {...(before ?? {}), taiwan: rest};
      } else container = {...(before ?? {}), taiwan};
    } else {
      container = {...(before ?? {}), taiwan: expected};
      if (sport === 'tennis') {
        if (taiwanNames) container.taiwanNames = taiwanNames;
        else delete container.taiwanNames;
      }
    }
    if (isDeepStrictEqual(before, container)) continue;
    const original = fs.readFileSync(file, 'utf8');
    data[field] = container;
    let targeted = replaceJsonField(original, [field, 'taiwan'], container.taiwan);
    if (sport === 'tennis' && !isDeepStrictEqual(before?.taiwanNames, container.taiwanNames))
      targeted = targeted && setAdjacentJsonField(targeted,[field],'taiwan','taiwanNames',container.taiwanNames);
    fs.writeFileSync(file, targeted ?? (JSON.stringify(data, null, 2) + (original.endsWith('\n') ? '\n' : '')));
    changed.push(file);
  }
  if (options.hockey !== false) {
    const {syncHockeyV2Lottery} = await import('./hockey-lottery.mjs');
    changed.push(...await syncHockeyV2Lottery(path.resolve(dataDir)));
  }
  return changed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const changed = await syncV2Lottery(process.argv[2] ?? defaultDataDir);
  console.log('新版單場頁運彩盤已更新', changed.length, '個檔案');
}
