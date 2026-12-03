import catalog from '../data/team-names.json' with { type: 'json' };
import { gradeSide } from './build-cover-rates.mjs';
import { findOddsHistory } from './odds.mjs';
import { day, espnGames, leagues, nbaTeamKey, scoreboard, shift } from './sports.mjs';

const nba = leagues.find(league => league.id === 'nba');
const voidStatuses = new Map([['postponed', '延賽'], ['cancelled', '取消']]);
const espnDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', dateStyle: 'short' });
const validScore = score => score?.length === 2 && score.every(value => Number.isInteger(value) && value >= 0);
const sameScore = (left, right) => left[0] === right[0] && left[1] === right[1];

export const taipeiTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function targetGames(today, date, daily) {
  const nbaGames = snapshot => snapshot?.leagues.find(league => league.id === 'nba')?.games ?? [];
  return [...new Map([...nbaGames(daily), ...nbaGames(today)]
    .filter(game => day(game.start) === date)
    .map(game => [String(game.espnId ?? game.id), game])).values()]
    .sort((left, right) => Date.parse(left.start) - Date.parse(right.start));
}

export async function checkScoreboards(date, fetcher = fetch, warn = console.warn) {
  // A Taipei calendar day overlaps two ESPN (US Eastern) scoreboard dates.
  const dates = [shift(date, -1), date];
  return new Map(await Promise.all(dates.map(async espnDate => {
    try {
      const response = await fetcher(scoreboard(nba, espnDate), { signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return [espnDate, espnGames(await response.json(), nba)];
    } catch (error) {
      warn(`警告：ESPN ${espnDate} 賽程無法取得（${error.message}），沿用該日的本地賽事資料。`);
      return [espnDate, null];
    }
  })));
}

export function reconcileGames(games, boards, date) {
  const localIds = new Set(games.map(game => String(game.espnId ?? game.id)));
  const remote = new Map([...boards.values()].flatMap(games => games ?? []).map(game => [game.id, game]));
  for (const game of remote.values()) {
    if (day(game.start) === date && !voidStatuses.has(game.status) && !localIds.has(game.id)) {
      throw new Error(`ESPN 賽事 ${game.id} 尚未出現在本地賽程，取消出圖。`);
    }
  }
  return games.map(game => {
    if (voidStatuses.has(game.status)) return game;
    const id = String(game.espnId ?? game.id);
    const verified = remote.get(id);
    if (!verified) {
      if (boards.get(espnDay.format(new Date(game.start)))) {
        throw new Error(`ESPN 賽程缺少本地賽事 ${id}，取消出圖。`);
      }
      return game;
    }
    if (voidStatuses.has(verified.status)) return { ...game, status: verified.status };
    if (day(verified.start) !== date) {
      throw new Error(`ESPN 賽事 ${id} 的台灣開賽日期與本地資料不一致，取消出圖。`);
    }
    if (validScore(game.score) && validScore(verified.score) && !sameScore(game.score, verified.score)) {
      throw new Error(`ESPN 比分不一致，賽事 ${id} 本地 ${game.score.join('–')}、ESPN ${verified.score.join('–')}，取消出圖。`);
    }
    if (verified.status === 'final' && (!validScore(game.score) || !validScore(verified.score))) {
      throw new Error(`ESPN 賽事 ${id} 已完賽，本地或 ESPN 缺少完賽比分，取消出圖。`);
    }
    return { ...game, status: verified.status };
  });
}

function pinnacleLines(game, history) {
  const market = game.odds?.international;
  if (market?.source != null && market.source !== 'pinnacle') return [null, null];
  const archived = findOddsHistory(history, game)?.international;
  // Before source tags were added, this field could also contain the ESPN fallback.
  const close = archived?.source === 'pinnacle' ? archived.close : null;
  return ['spread', 'total'].map(field => {
    const value = close?.[field] ?? (market?.source === 'pinnacle' ? market[field] : null);
    return Number.isFinite(value) ? value : null;
  });
}

function teamName(team) {
  const key = nbaTeamKey(team.key ?? team.abbreviation);
  const name = catalog.nba[key]?.taiwan;
  if (!name) throw new Error(`team-names.json 缺少 NBA 球隊 ${key}`);
  return name;
}

function cardRow(game, history) {
  const row = {
    id: game.id, time: taipeiTime.format(new Date(game.start)),
    away: teamName(game.away), home: teamName(game.home),
  };
  const notice = voidStatuses.get(game.status);
  if (notice) return { ...row, notice };
  if (game.status !== 'final' || !validScore(game.score)) return { ...row, notice: '尚未完賽' };

  const [away, home] = game.score;
  const [spread, total] = pinnacleLines(game, history);
  const side = spread === null ? null : gradeSide(home - away, spread);
  const coveredBy = side === 'wins' ? row.home : side === 'losses' ? row.away : null;
  const cover = side === null ? '無盤' : coveredBy ? coveredBy + '過盤' : '走盤';
  const points = away + home;
  const size = total === null ? '無盤' : points > total ? '開大' : points < total ? '開小' : '走盤';
  return { ...row, score: game.score, spread, total, cover, coveredBy, size };
}

export function buildCard(games, history, date, { fallback = false } = {}) {
  const playable = games.filter(game => !voidStatuses.has(game.status));
  const finals = playable.filter(game => game.status === 'final' && validScore(game.score)).length;
  const unfinished = playable.length - finals;
  if (!playable.length || (unfinished && !fallback)) return null;

  const rows = games.map(game => cardRow(game, history));
  const pageCount = Math.ceil(rows.length / 16);
  const pageSize = Math.ceil(rows.length / pageCount);
  const pages = Array.from({ length: pageCount }, (_, index) => rows.slice(index * pageSize, (index + 1) * pageSize));
  return { date, games: rows.length, finals, unfinished, fallback: unfinished > 0, pages };
}
