// All scores in this module are in home, away order. Distributions carry their own denominators.
export const scorePair = value => Array.isArray(value) && value.length === 2 &&
  value.every(x => Number.isSafeInteger(x) && x >= 0);
export const sum = values => values.reduce((total,value) => total + value,0);
export const mean = values => values.length ? Number((sum(values)/values.length).toFixed(2)) : null;
export const comparison = difference => difference > 0 ? 0 : difference < 0 ? 2 : 1;
export const band = (value,ends) => ends.filter(end => value > end).length;
export const tally = (values,size) => {
  const counts = Array(size).fill(0);
  for (const value of values) counts[value]++;
  return {n:values.length,counts};
};
const distribution = (rows,size,read) => tally(rows.flatMap(row => {
  const value = read(row);
  return Number.isInteger(value) && value >= 0 && value < size ? [value] : [];
}),size);
export const teamSide = (row,key) => row.teams.indexOf(key);
const oriented = (score,side) => side === 0 ? score : score.toReversed();
const footballPeriods = ['full','half1'];
const nbaPeriods = ['final','half1','q1','q2','q3','q4'];
const nbaSlices = {reg:[0,4],half1:[0,2],half2:[2,4],q1:[0,1],q2:[1,2],q3:[2,3],q4:[3,4]};
export function footballScores(row) {
  const half1 = scorePair(row.half) && row.half.every((goal,i) => goal <= row.score[i]) ? row.half : null;
  return {full:row.score,half1,half2:half1 && row.score.map((goal,i) => goal-half1[i])};
}

export function nbaScores(row) {
  const periods = row.periods;
  if (!Array.isArray(periods) || periods.length !== 2 || !periods.every((side,i) =>
    Array.isArray(side) && side.length >= 4 && side.every(n => Number.isSafeInteger(n) && n >= 0) &&
    sum(side) === row.score[i]) || periods[0].length !== periods[1].length) return {final:row.score};
  return {final:row.score,...Object.fromEntries(Object.entries(nbaSlices).map(([key,[start,end]]) =>
    [key,periods.map(side => sum(side.slice(start,end)))]))};
}

export function periodStats(rows,side,period,nba) {
  const samples = rows.flatMap(row => row.scores[period] ? [oriented(row.scores[period],side(row))] : []);
  const totals = samples.map(sum);
  const points = samples.map(row => row[0]);
  const allowed = samples.map(row => row[1]);
  const full = period === 'full' || period === 'final';
  const stats = {
    n:samples.length, for:mean(points), against:mean(allowed), total:mean(totals),
    result:distribution(samples,3,([a,b]) => comparison(a-b)),
  };
  if (nba && !full) return stats;

  const scoreBins = values => nba ?
    distribution(values,7,value => band(value,[89,99,109,119,129,139])) :
    distribution(values,5,value => Math.min(value,4));
  return {...stats,
    totals:nba ? distribution(totals,9,value => band(value,[189,199,209,219,229,239,249,259])) :
      distribution(totals,full ? 8 : 3,value => Math.min(value,full ? 7 : 2)),
    ...(full ? {
      teamScores:scoreBins(points),againstScores:scoreBins(allowed),
      parity:distribution(totals,2,value => value%2),
      teamParity:distribution(points,2,value => value%2),
      ...(!nba ? {both:distribution(samples,2,pair => Number(pair.every(x => x > 0)))} : {}),
    } : {parity:distribution(totals,2,value => value%2)}),
  };
}

export function leagueStats(rows,period) {
  const scores = rows.map(row => row.scores[period]);
  return {n:scores.length,total:mean(scores.map(sum)),
    result:distribution(scores,3,([home,away]) => comparison(home-away))};
}

export function scoreMargin(rows,side,nba) {
  const ends = nba ? [-15,-10,-6,-1,5,9,14] : [-3,-2,-1,0,1,2];
  return tally(rows.map(({score}) => ends.length-band(score[side]-score[1-side],ends)),ends.length+1);
}

const transition = (rows,side,to) => distribution(rows,9,row => {
  const {half1,[to]:full} = row.scores;
  const i = side(row), sign = i ? -1 : 1;
  if (half1 && full) return 3*comparison(sign*(half1[0]-half1[1])) + comparison(sign*(full[0]-full[1]));
});

export function footballStats(rows,key) {
  const side = row => teamSide(row,key);
  return {
    periods:Object.fromEntries(footballPeriods.map(period => [period,periodStats(rows,side,period,false)])),
    transition:transition(rows,side,'full'),
    moreGoals:distribution(rows,3,row => row.scores.half1 ? comparison(sum(row.scores.half1)-sum(row.scores.half2)) : null),
    firstGoal:distribution(rows,3,row => !sum(row.score) ? 2 :
      row.firstGoal === key ? 0 : row.firstGoal === row.teams[1-side(row)] ? 1 : null),
  };
}

export function cornerStats(rows,key) {
  const full = rows.filter(row => scorePair(row.corners?.full));
  const half = rows.filter(row => scorePair(row.corners?.half));
  const pairs = full.map(row => oriented(row.corners.full,teamSide(row,key)));
  const totals = pairs.map(sum);
  return {
    n:full.length,for:mean(pairs.map(pair => pair[0])),against:mean(pairs.map(pair => pair[1])),
    totals:distribution(totals,8,total => band(total,[6,7,8,9,10,11,12])),
    margin:distribution(pairs,7,([a,b]) => Math.max(-3,Math.min(3,a-b))+3),
    parity:distribution(totals,2,total => total%2),
    half:{n:half.length,total:mean(half.map(row => sum(row.corners.half)))},
  };
}

export function highestNbaQuarters(row) {
  if (!row.scores.reg) return [];
  const totals = ['q1','q2','q3','q4'].map(key => sum(row.scores[key]));
  const highest = Math.max(...totals);
  return totals.flatMap((value,i) => value === highest ? [i] : []);
}

export function nbaStats(rows,key) {
  const side = row => teamSide(row,key);
  return {
    periods:Object.fromEntries(nbaPeriods.map(period => [period,periodStats(rows,side,period,true)])),
    highest:distribution(rows,5,row => {
      const highest = highestNbaQuarters(row);
      return highest.length > 1 ? 4 : highest[0];
    }),
  };
}
