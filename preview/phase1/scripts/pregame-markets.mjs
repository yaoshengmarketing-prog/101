import {historicalMarket, historicalQuote} from './odds-backfill-data.mjs';
import {scorePair, sum, tally} from './pregame-metrics.mjs';

export const books = ['taiwan','international'];
export const markets = ['moneyline','spread','total'];
const channels = {
  taiwan:['taiwan-official','taiwan-scoreboard'],
  international:['pinnacle','espn-draftkings'],
};
const selections = {moneyline:['home','draw','away'],spread:['home','draw','away'],total:['over','under']};

function priceLine(raw,market,phase) {
  if (!raw) return null;
  const prices = Object.fromEntries(selections[market].flatMap(key => {
    const price = (market === 'moneyline' ? raw[market] : raw[market+'Price'])?.[key];
    return Number.isFinite(price) && price > 1 ? [[key,price]] : [];
  }));
  const line = market === 'moneyline' ? null : raw[market];
  const suspended = raw.suspended?.includes(market);
  if (!suspended && (market === 'moneyline' ? !Object.keys(prices).length : !Number.isFinite(line))) return null;
  return {line:line ?? null,prices,phase,...(suspended ? {status:'suspended'} : {})};
}

export function observedLines(record,book,market,cut) {
  const feeds = channels[book].map(channel => {
    return (record?.markets?.[[book,channel,market].join('/')] ?? []).flatMap(row => {
      if (!(Date.parse(row.firstObservedAt) < cut)) return [];
      const last = Date.parse(row.lastObservedAt) < cut ? row.lastObservedAt : row.firstObservedAt;
      return [{line:row.line,prices:row.prices,first:row.firstObservedAt,last,status:row.status}];
    });
  }).filter(rows => rows.length);
  if (book === 'taiwan') feeds.sort((a,b) => Date.parse(b.at(-1).last) - Date.parse(a.at(-1).last));
  return feeds[0] ?? [];
}

export function snapshotFor(snapshots,row) {
  const entry = snapshots?.[row.id+'/'+new Date(row.start).toISOString()];
  return entry && entry.home === row.teams[0] && entry.away === row.teams[1] ? entry : null;
}

export function currentMarkets({game, marketGame, fixture, archive, snapshots, cut, canUseMarketGame, taiwan}) {
  return Object.fromEntries(markets.map(market => [market,Object.fromEntries(books.map(book => {
    const observed = observedLines(snapshotFor(snapshots,fixture),book,market,cut);
    if (observed.length) return [book,observed];
    const saved = canUseMarketGame ? (marketGame ?? game).odds?.[book] : null;
    const open = archive?.[book]?.open ?? (book === 'international' && canUseMarketGame ?
      (marketGame ?? game).internationalOpen : saved?.open);
    const override = book === 'taiwan' && taiwan;
    const last = override || saved || archive?.[book]?.close;
    const current = priceLine(last,market,'last');
    if (current && override?.capturedAt) current.last = override.capturedAt;
    return [book,[priceLine(open,market,'open'),current].filter(Boolean)];
  }))]));
}

// Use each fixture's archived international close, or its pregame open if that market is missing.
export function historicalLine(record,market) {
  return historicalQuote(record,market)?.line ?? null;
}

// Quarter lines split into the adjacent half-goal lines, each worth half a game.
export function settleQuarter(delta,line) {
  if (!Number.isInteger(line*4)) return null;
  const edges = Math.abs(line*4)%2 ? [delta-0.25,delta+0.25] : [delta,delta];
  return 2-sum(edges.map(Math.sign));
}

export function fixtureQuotes(row) {
  return Object.fromEntries(['spread','total'].map(market =>
    [market,historicalMarket(row.venueOdds ?? row.odds,row.backfill,market)]));
}

export function venueMarkets(rows,side,period) {
  const spread = {n:0,favorite:tally([],5),underdog:tally([],5),level:tally([],5)};
  const total = tally([],5);
  const phases = {spread:{close:0,open:0},total:{close:0,open:0}};
  for (const row of rows) {
    const score = row.scores[period];
    if (!scorePair(score)) continue;
    const quotes = fixtureQuotes(row);
    const spreadLine = quotes.spread?.line ?? null;
    const totalLine = quotes.total?.line ?? null;
    if (spreadLine !== null) {
      phases.spread[quotes.spread.phase]++;
      const handicap = side ? -spreadLine : spreadLine;
      const bucket = spread[handicap < 0 ? 'favorite' : handicap > 0 ? 'underdog' : 'level'];
      bucket.counts[settleQuarter(score[side]-score[1-side]+handicap,spreadLine)]++;
      bucket.n++;
      spread.n++;
    }
    if (totalLine !== null) {
      phases.total[quotes.total.phase]++;
      total.counts[settleQuarter(sum(score)-totalLine,totalLine)]++;
      total.n++;
    }
  }
  return {games:rows.length,spread,total,phases};
}
