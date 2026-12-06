import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import format from '../../preview/phase1/assets/format.js';

export const LOTTERY = 'https://www-talo-ssb-pr.sportslottery.com.tw/daily-coupons';
export const SCOREBOARD = 'https://www.esportslottery.com.tw';

export function validOddsSource({ source, sourcePage, lotteryEventId }) {
  const page = sourcePage || LOTTERY;
  return source === LOTTERY && /^https:\/\/www-talo-ssb-pr\.sportslottery\.com\.tw\//.test(page)
    || source === SCOREBOARD && /^https:\/\/www\.esportslottery\.com\.tw\/events\/football\/\d{4}-\d{2}-\d{2}\/[\w-]+-\d+$/.test(page)
      && page.endsWith('-' + lotteryEventId);
}

export const footballOddsFile = fileURLToPath(new URL('../official-odds-snapshots.json', import.meta.url));

export async function loadOddsSnapshots(oddsFile) {
  const file = oddsFile || footballOddsFile;
  let raw;
  try { raw = await fs.readFile(file, 'utf8'); }
  catch (error) {
    if (!oddsFile && error?.code === 'ENOENT') return {};
    throw error;
  }
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('台彩快照必須是以賽事 ID 為鍵的物件');
  return parsed;
}

export function oddsForTarget(target, snapshots) {
  const snapshot = snapshots[target.id];
  const empty = { status: 'not_acquired', capturedAt: null, source: LOTTERY,
    reason: '本場尚未取得已配對的台彩官方賠率快照。', lotteryEventId: null, markets: null };
  if (!snapshot) return empty;
  const sameTeams = String(snapshot.matchedHomeId) === target.home.id && String(snapshot.matchedAwayId) === target.away.id;
  const sameKickoff = Math.abs(Date.parse(snapshot.kickoffUTC) - Date.parse(target.kickoffUTC)) <= 3 * 3600000;
  const sourcePage = snapshot.sourcePage || LOTTERY;
  const validSource = validOddsSource(snapshot);
  const marketsValid = Array.isArray(snapshot.markets) && snapshot.markets.length > 0
    && snapshot.markets.every(m => typeof m.play === 'string' && m.play.length > 0
      && Array.isArray(m.odds) && m.odds.length > 0
      && m.odds.every(o => typeof o.choice === 'string' && o.choice.length > 0 && Number(o.price) > 1));
  const valid = String(snapshot.eventId) === target.id && sameTeams && sameKickoff
    && /^\d+$/.test(String(snapshot.lotteryEventId || '')) && Number.isFinite(Date.parse(snapshot.capturedAt))
    && validSource && marketsValid;
  if (!valid) return { ...empty, status: 'match_failed', reason: '快照的賽事 ID、主客隊、開球時間或必要欄位與本場不符；未顯示賠率。' };
  return { status: 'snapshot', lotteryEventId: String(snapshot.lotteryEventId),
    capturedAt: snapshot.capturedAt, source: snapshot.source, sourcePage,
    officialTeams: snapshot.officialTeams || null, markets: snapshot.markets,
    matchedHomeId: target.home.id, matchedAwayId: target.away.id, eventId: target.id };
}

const ways = [
  ['moneyline','不讓分',null,{home:'主勝',draw:'和局',away:'客勝'}],
  ['spreadPrice','讓分','spread',{home:'主勝',draw:'和局',away:'客勝'}],
  ['totalPrice','大小','total',{over:'大',under:'小'}],
];

export function snapshotMarkets(market, extra = [], teams = {}) {
  const main = ways.flatMap(([key,play,line,choices]) => {
    if (!market[key] || line && !Number.isFinite(market[line])) return [];
    const odds = Object.entries(choices).flatMap(([side,choice]) =>
      market[key][side] > 1 ? [{choice,price:market[key][side]}] : []);
    return odds.length ? [{play,threshold:line ? market[line] : null,odds}] : [];
  });
  const teamTotals = extra.flatMap(row => {
    if (!row.istradable || row.is4inrunning) return [];
    const total = format.footballTeamTotalLine(row,{away:[teams.away],home:[teams.home]});
    if (!total) return [];
    const odds = (row.selections ?? []).flatMap(selection => {
      const choice = String(selection.name ?? '').trim();
      const price = Number((1 + Number(selection.currentpriceup) / Number(selection.currentpricedown)).toFixed(4));
      return /^[大小]/.test(choice) && Number.isFinite(price) && price > 1 ? [{choice,price}] : [];
    });
    return odds.some(row => row.choice.startsWith('大')) && odds.some(row => row.choice.startsWith('小'))
      ? [{play:total.side === 'away' ? '客隊大小' : '主隊大小',threshold:total.line,odds}] : [];
  });
  return [...main,...teamTotals];
}

export function previewFootballOdds(game, snapshots, asOf) {
  if (!game.espnId || !game.home.id || !game.away.id) return undefined;
  const snapshot = oddsForTarget({...game,id:String(game.espnId),kickoffUTC:game.start},snapshots);
  if (snapshot.status !== 'snapshot' || Date.parse(snapshot.capturedAt) > asOf ||
      Date.parse(snapshot.capturedAt) >= Date.parse(game.start)) return undefined;
  const market = {code:snapshot.lotteryEventId};
  for (const [key,play,line,choices] of ways) {
    const saved = snapshot.markets.find(row => row.play === play);
    if (!saved) continue;
    market[key] = Object.fromEntries(Object.entries(choices).flatMap(([side,choice]) => {
      const price = saved.odds.find(row => row.choice === choice)?.price;
      return Number(price) > 1 ? [[side,Number(price)]] : [];
    }));
    if (line && Number.isFinite(saved.threshold)) market[line] = saved.threshold;
  }
  const markets = snapshot.markets.flatMap(row => {
    const total = format.footballTeamTotalLine(row,{away:[snapshot.officialTeams?.away],home:[snapshot.officialTeams?.home]});
    return total ? [{play:total.side === 'away' ? '客隊大小' : '主隊大小',threshold:total.line}] : [];
  });
  if (markets.length) market.markets = markets;
  return Object.keys(market).length > 1 ? market : undefined;
}
