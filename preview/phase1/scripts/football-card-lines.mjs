import {americanPrice,matchOdds} from './odds.mjs';
import {cornerTeams,readCornerArchive,sameCornerGame,writeCornerJson} from './football-corners.mjs';
import {footballSeason} from './football-pregame.mjs';
import {isDeepStrictEqual} from 'node:util';

const time = Date.parse;
const types = {total:['over','under'],spread:['home','away']};
const ready = (row,now) => row.type === 'matchup' && row.status === 'pending' && row.isLive === false &&
  time(row.startTime) > now;

export function validCardQuote(quote,kind) {
  return Number.isFinite(quote?.line) && Number.isInteger(quote.line*4) && Math.abs(quote.line) < 100 &&
    (kind !== 'total' || quote.line >= 0) &&
    types[kind].every(side => Number.isFinite(quote.prices?.[side]) && quote.prices[side] > 1);
}

export function parseCardLines(matchups,markets,observedAt) {
  const now = time(observedAt);
  const parents = new Map(matchups.filter(row => ready(row,now) && row.units === 'Regular' && row.parentId == null)
    .map(row => [String(row.id),row]));
  const children = Map.groupBy(matchups.filter(row => ready(row,now) && ['Bookings','Cards'].includes(row.units) &&
    row.parentId != null),row => String(row.parentId));
  const open = Map.groupBy(markets.filter(row => row.period === 0 && row.isAlternate === false && row.status === 'open' &&
    Object.hasOwn(types,row.type) && (row.cutoffAt == null || time(row.cutoffAt) > now)),row => String(row.matchupId));
  return [...children].flatMap(([id,rows]) => {
    const parent = parents.get(id), child = rows[0];
    if (!parent || rows.length !== 1 || time(parent.startTime) !== time(child.startTime)) return [];
    const [home,away] = ['home','away'].map(side => parent.participants?.find(p => p.alignment === side)?.name);
    if (![home,away].every(name => typeof name === 'string' && name.trim())) return [];
    const offers = {};
    for (const [kind,list] of Map.groupBy(open.get(String(child.id)) ?? [],market => market.type)) {
      if (list.length !== 1) continue;
      const pair = types[kind].map(side => list[0].prices?.filter(price => price?.designation === side));
      if (pair.some(values => values?.length !== 1)) continue;
      const [first,second] = pair.map(values => values[0]);
      if (!(kind === 'total' ? first.points === second.points : first.points === -second.points)) continue;
      const quote = {line:first.points,prices:Object.fromEntries([first,second].map(p => [p.designation,americanPrice(p.price)]))};
      if (validCardQuote(quote,kind)) offers[kind] = quote;
    }
    return Object.keys(offers).length ? [{home,away,start:parent.startTime,unit:child.units,...offers}] : [];
  });
}

export function storeCardLine(archive,league,game,quote,observedAt) {
  const at = time(observedAt), kickoff = time(game.start);
  const eventId = String(game.espnId ?? game.id), teams = cornerTeams(game);
  if (!quote || !(at < kickoff && kickoff === time(quote.start)) || game.status !== 'scheduled' ||
      game.timeValid === false || game.isLive === true || !/^\d+$/.test(eventId) ||
      teams.some(id => !/^\d+$/.test(id) || Number(id) <= 0) || teams[0] === teams[1] ||
      !['Bookings','Cards'].includes(quote.unit)) return false;
  const key = league+'/'+eventId, old = archive.matches[key];
  if (old && (!(at < time(old.start)) || at < time(old.observedAt))) return false;
  const sample = Object.fromEntries(Object.keys(types).filter(kind => validCardQuote(quote[kind],kind))
    .map(kind => [kind,quote[kind]]));
  if (!Object.keys(sample).length) return false;
  const identity = {eventId,league,start:game.start,teams};
  const prior = sameCornerGame(identity,old) && old.unit === quote.unit ? old : null;
  if (prior && Object.keys(sample).every(kind => isDeepStrictEqual(sample[kind],prior[kind]))) return false;
  archive.matches[key] = {...prior,...identity,unit:quote.unit,...sample,observedAt,source:'pinnacle'};
  if (!(time(archive.updatedAt) >= at)) archive.updatedAt = observedAt;
  return true;
}

export async function saveCardLines(dataDir,league,games,matchups,markets,observedAt) {
  const rows = parseCardLines(matchups,markets,observedAt);
  if (!rows.length) return 0;
  let count = 0;
  for (const [season,fixtures] of Map.groupBy(games,game => footballSeason(game.start))) {
    const archive = await readCornerArchive(dataDir,'football-card-lines',season);
    const changed = fixtures.filter(game => {
      const candidate = matchOdds(game,rows,league,'international');
      return candidate?.difference === 0 && storeCardLine(archive,league,game,candidate.row,observedAt);
    }).length;
    if (!changed) continue;
    await writeCornerJson(dataDir,['football-card-lines',season+'.json'],archive);
    count += changed;
  }
  return count;
}
