import {comparison, scorePair, sum, tally, teamSide} from './pregame-metrics.mjs';

export const books = ['taiwan','international'];
export const markets = ['moneyline','spread','total'];
const channels = {
  taiwan:['taiwan-scoreboard','taiwan-official'],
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
  for (const channel of channels[book]) {
    const rows = (record?.markets?.[[book,channel,market].join('/')] ?? []).flatMap(row => {
      if (!(Date.parse(row.firstObservedAt) < cut)) return [];
      const last = Date.parse(row.lastObservedAt) < cut ? row.lastObservedAt : row.firstObservedAt;
      return [{line:row.line,prices:row.prices,first:row.firstObservedAt,last,status:row.status}];
    });
    if (rows.length) return rows;
  }
  return [];
}

export function snapshotFor(snapshots,row) {
  const entry = snapshots?.[row.id+'/'+new Date(row.start).toISOString()];
  return entry && entry.home === row.teams[0] && entry.away === row.teams[1] ? entry : null;
}

export function currentMarkets({game, marketGame, fixture, archive, snapshots, cut, canUseMarketGame}) {
  return Object.fromEntries(markets.map(market => [market,Object.fromEntries(books.map(book => {
    const observed = observedLines(snapshotFor(snapshots,fixture),book,market,cut);
    if (observed.length) return [book,observed];
    const saved = canUseMarketGame ? (marketGame ?? game).odds?.[book] : null;
    const open = archive?.[book]?.open ?? (book === 'international' && canUseMarketGame ?
      (marketGame ?? game).internationalOpen : saved?.open);
    const last = saved ?? archive?.[book]?.close;
    return [book,[priceLine(open,market,'open'),priceLine(last,market,'last')].filter(Boolean)];
  }))]));
}

// Use each fixture's archived international close, or its pregame open if that market is missing.
export function historicalLine(record,market) {
  for (const phase of ['close','open']) {
    const row = record?.international?.[phase];
    const line = row?.[market];
    if (Number.isFinite(line) && Number.isInteger(line*4) &&
        (market !== 'total' || line >= 0) && !row.suspended?.includes(market)) return line;
  }
  return null;
}

// Quarter lines split into the adjacent half-goal lines, each worth half a game.
export function settleQuarter(delta,line) {
  if (!Number.isInteger(line*4)) return null;
  const edges = Math.abs(line*4)%2 ? [delta-0.25,delta+0.25] : [delta,delta];
  return 2-sum(edges.map(Math.sign));
}

export function venueMarkets(rows,side,period) {
  const spread = {n:0,favorite:tally([],5),underdog:tally([],5),level:tally([],5)};
  const total = tally([],5);
  for (const row of rows) {
    const score = row.scores[period];
    if (!scorePair(score)) continue;
    const odds = row.venueOdds ?? row.odds;
    const spreadLine = historicalLine(odds,'spread');
    const totalLine = historicalLine(odds,'total');
    if (spreadLine !== null) {
      const handicap = side ? -spreadLine : spreadLine;
      const bucket = spread[handicap < 0 ? 'favorite' : handicap > 0 ? 'underdog' : 'level'];
      bucket.counts[settleQuarter(score[side]-score[1-side]+handicap,spreadLine)]++;
      bucket.n++;
      spread.n++;
    }
    if (totalLine !== null) {
      total.counts[settleQuarter(sum(score)-totalLine,totalLine)]++;
      total.n++;
    }
  }
  return {games:rows.length,spread,total};
}

export function internationalMoneyline(rows,key,nba) {
  const periods = nba ? ['reg','final'] : ['full'];
  const details = rows.flatMap((row,i) => {
    const observed = observedLines(row.snapshot,'international','moneyline',Date.parse(row.start)).at(-1);
    const archived = priceLine(row.odds?.international?.close,'moneyline','last');
    if (![observed,archived].some(line => line && line.status !== 'suspended')) return [];
    const side = teamSide(row,key);
    return [[i,periods.map(period => {
      const score = row.scores[period];
      return score ? comparison(score[side]-score[1-side]) : null;
    })]];
  });
  return {details,result:periods.map((_,i) => tally(details.flatMap(([,results]) =>
    results[i] === null ? [] : [results[i]]),3))};
}
