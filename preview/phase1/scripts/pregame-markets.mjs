import {comparison, sum, tally, teamSide} from './pregame-metrics.mjs';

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

export function originalMarket(row,book,market) {
  const observed = observedLines(row.snapshot,book,market,Date.parse(row.start)).at(-1);
  if (observed && observed.status !== 'suspended') return observed;
  const archive = priceLine(row.odds?.[book]?.close,market,'last');
  if (archive && archive.status !== 'suspended') return archive;
  if (market === 'moneyline') return null;
  if (book === 'taiwan' && Number.isFinite(row.taiwanLine?.[market])) {
    return {line:row.taiwanLine[market],threeWay:!!row.taiwanLine.threeWay};
  }
  if (book === 'international' && Number.isFinite(row.internationalLine?.[market])) {
    return {line:row.internationalLine[market]};
  }
  return null;
}

// Quarter lines split into the two adjacent half-goal thresholds, with the stake split in half.
export function settleQuarter(delta,line) {
  if (!Number.isInteger(line*4)) return null;
  const edges = Math.abs(line*4)%2 ? [delta-0.25,delta+0.25] : [delta,delta];
  return 2-sum(edges.map(Math.sign));
}

const isThree = line => line.threeWay || Number.isFinite(line.prices?.draw);
function settle(score,side,market,line,nba,handicap,resultSide = side) {
  const diff = score[side]-score[1-side];
  if (market === 'moneyline') return comparison(diff);
  if (market === 'total') {
    const delta = sum(score)-line.line;
    return nba ? comparison(delta) : settleQuarter(delta,line.line);
  }
  const adjusted = diff+handicap;
  if (nba) return comparison(adjusted);
  return isThree(line) ? comparison(resultSide ? -adjusted : adjusted) : settleQuarter(adjusted,line.line);
}

const category = (market,line,nba) => {
  if (nba || market === 'moneyline') return 'three';
  return market === 'spread' && isThree(line) ? 'draw' : 'split';
};

export function footballSpreadBaseline(rows,line) {
  if (!Number.isFinite(line?.line) || line.status === 'suspended') return null;
  const kind = category('spread',line,false);
  return [1,0].map(side => tally(rows.flatMap(row => {
    const result = settle(row.scores.full,side,'spread',line,false,line.line*(side ? -1 : 1),0);
    return result === null ? [] : [result];
  }),kind === 'split' ? 5 : 3));
}

export function nbaLeagueResults(rows,period,lines) {
  const scores = rows.flatMap(row => row.scores[period] ? [row.scores[period]] : []);
  return {
    result:tally(scores.map(score => comparison(score[0]-score[1])),3),
    spread:Object.fromEntries(Object.entries(lines).flatMap(([book,market]) =>
      Number.isFinite(market?.line) && market.status !== 'suspended' ? [[book,{line:market.line,
        ...tally(scores.map(score => settle(score,0,'spread',market,true,market.line)),3)}]] : [])),
  };
}

export function marketReplay(rows,key,fixtureSide,market,book,active,nba) {
  const periodKeys = nba ? ['reg','final'] : ['full'];
  const wanted = active && active.status !== 'suspended' ? active : null;
  const samples = rows.map(row => {
    const side = teamSide(row,key);
    const original = originalMarket(row,book,market);
    const homeHandicap = market === 'spread' && original ? original.line*(side ? -1 : 1) : 0;
    const sameHandicap = market === 'spread' && wanted ? wanted.line*(fixtureSide ? -1 : 1) : 0;
    const own = periodKeys.map(period => {
      const score = row.scores[period];
      return original && score ? settle(score,side,market,original,nba,homeHandicap) : null;
    });
    const appropriateVenue = nba || fixtureSide === side;
    const replay = periodKeys.map(period => {
      const score = row.scores[period];
      return wanted && score && appropriateVenue ? settle(score,side,market,wanted,nba,sameHandicap,fixtureSide) : null;
    });
    const comparable = !!original && !!wanted && (market === 'spread' ?
      homeHandicap === sameHandicap && category(market,original,nba) === category(market,wanted,nba) :
      market === 'total' ? original.line === wanted.line : true);
    const high = market === 'total' && wanted && appropriateVenue ? periodKeys.map(period => row.scores[period] ?
      comparison(sum(row.scores[period])-wanted.line) : null) : null;
    return {original,own,replay,comparable,high};
  });
  const aggregate = (list,field,index,kind) => tally(list.flatMap(row =>
    Number.isInteger(row[field]?.[index]) ? [row[field][index]] : []),kind === 'split' ? 5 : 3);
  const result = periodKeys.map((period,i) => {
    const kind = wanted ? category(market,wanted,nba) : 'three';
    const originals = ['three','draw','split'].flatMap(type => {
      const group = samples.filter(row => row.original && category(market,row.original,nba) === type);
      return group.length ? [[type,aggregate(group,'own',i,type)]] : [];
    });
    const sameLine = aggregate(samples.filter(row => row.comparable),'own',i,kind);
    return {
      period,kind,
      original:originals,valid:sum(originals.map(([,result]) => result.n)),missing:samples.filter(row => !row.original).length,
      noScore:samples.filter(row => row.original && row.own[i] === null).length,
      replay:aggregate(samples,'replay',i,kind),sameLine,
      ...(market === 'total' ? {high:aggregate(samples,'high',i,'three')} : {}),
    };
  });
  const details = samples.flatMap(({original,own,replay,comparable},i) =>
    original || replay.some(value => value !== null) ? [[i,original?.line ?? null,
      original ? category(market,original,nba) : null,own,replay,comparable]] : []);
  return {result,details};
}
