import {sameCornerGame} from './football-corners.mjs';
import {cardKey} from './football-cards.mjs';
import {validCardQuote} from './football-card-lines.mjs';
import {internationalCardLeagues} from './football-card-fixtures.mjs';
import {localizedReferee,refereeDomesticLeague} from './football-referee-names.mjs';
import {band,mean,scorePair,sum,tally,teamSide} from './pregame-metrics.mjs';
import {settleQuarter} from './pregame-markets.mjs';

const time = Date.parse;
const minimum = 5;
const totalCards = ({yellow,red}) => yellow.map((n,i) => n+red[i]);

export function cardLine(archive,league,fixture,cut) {
  const row = archive?.matches?.[cardKey(league,fixture.id)];
  return row?.league === league && row.eventId === fixture.id && row.source === 'pinnacle' && sameCornerGame(row,fixture) &&
    time(row.observedAt) < Math.min(cut,time(fixture.start)) ? row : null;
}

export function cardOverResults(rows,archives) {
  const outcomes = rows.flatMap(row => {
    const line = cardLine(archives?.[row.season],row.league,row,time(row.start));
    // The public feed uses Bookings. No verified settlement rules for other unit labels.
    if (line?.unit !== 'Bookings' || !validCardQuote(line.total,'total') || !scorePair(row.cards?.bookings)) return [];
    return [settleQuarter(sum(row.cards.bookings)-line.total.line,line.total.line)];
  });
  return outcomes.length >= minimum && outcomes.length*5 >= rows.length*4 ? tally(outcomes,5) : null;
}

function averages(rows,key) {
  const average = field => {
    const sample = rows.filter(row => scorePair(row.cards?.[field]));
    const pairs = sample.map(row => {
      const side = teamSide(row,key);
      return [row.cards[field][side],row.cards[field][1-side]];
    });
    return {n:pairs.length,values:[0,1].map(i => mean(pairs.map(pair => pair[i])))};
  };
  const counted = rows.filter(row => scorePair(row.cards?.yellow) && scorePair(row.cards?.red));
  const totals = counted.map(row => sum(totalCards(row.cards)));
  return {average,totals};
}

export function recentTeamCardStats(rows,key) {
  const {average,totals} = averages(rows.slice(0,10),key);
  return {yellow:average('yellow'),total:{n:totals.length,value:mean(totals)}};
}

export function teamCardStats(rows,key,lines) {
  const {average,totals} = averages(rows,key);
  return {yellow:average('yellow'),red:average('red'),fouls:average('fouls'),
    total:{n:totals.length,value:mean(totals)},distribution:tally(totals.map(n => band(n,[2,3,4,5])),5),
    over:cardOverResults(rows,lines)};
}

function refereeAverage(rows) {
  if (rows.length < minimum) return null;
  return {n:rows.length,yellow:mean(rows.map(row => sum(row.yellow))),red:mean(rows.map(row => sum(row.red)))};
}

export function indexRefereeCards(archives) {
  const byReferee = new Map();
  for (const [season,archive] of Object.entries(archives)) {
    for (const row of Object.values(archive?.matches ?? {})) {
      if (!row.referee?.key || row.refereeUnconfirmed || !scorePair(row.yellow) || !scorePair(row.red)) continue;
      const start = time(row.start), knownEnd = time(row.endedAt);
      const finished = knownEnd > start ? knownEnd : start+86400000;
      const records = byReferee.get(row.referee.key) ?? [];
      records.push({...row,season:Number(season),finished});
      byReferee.set(row.referee.key,records);
    }
  }
  return byReferee;
}

export function refereeCardStats(assignment,history,season,cut) {
  if (!assignment) return null;
  const name = localizedReferee(assignment);
  if (!name) return {pendingTranslation:true};
  const homeLeague = refereeDomesticLeague(assignment);
  const matches = (history?.get(assignment.key) ?? []).filter(row =>
    (row.season === season || row.season === season-1) && row.finished < cut);
  const international = matches.filter(row => internationalCardLeagues.has(row.league));
  const domestic = matches.filter(row => row.league === homeLeague);
  const included = [...international,...domestic];
  return {name,international:refereeAverage(international),domestic:refereeAverage(domestic),
    sides:included.length >= minimum ? {n:included.length,
      international:international.length > 0,domestic:domestic.length > 0,
      values:[0,1].map(i => mean(included.map(row => totalCards(row)[i])))} : null};
}
