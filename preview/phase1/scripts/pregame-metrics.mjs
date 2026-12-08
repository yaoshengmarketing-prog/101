// All scores in this module are in home, away order. Distributions carry their own denominators.
export const scorePair = value => Array.isArray(value) && value.length === 2 &&
  value.every(x => Number.isSafeInteger(x) && x >= 0);
export const sum = values => values.reduce((total,value) => total + value,0);
export const mean = values => values.length ? Number((sum(values)/values.length).toFixed(2)) : null;
const median = values => {
  const sorted = values.toSorted((a,b) => a-b);
  return sorted.length ? mean([sorted[Math.floor((sorted.length-1)/2)],sorted[Math.floor(sorted.length/2)]]) : null;
};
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
export const footballPeriods = ['full','half1','half2'];
export const nbaPeriods = ['reg','final','half1','q1','half2','q2','q3','q4'];
const nbaSlices = {reg:[0,4],half1:[0,2],half2:[2,4],q1:[0,1],q2:[1,2],q3:[2,3],q4:[3,4]};
const footballLines = {full:[1.5,2.5,3.5],half1:[0.5,1.5],half2:[0.5,1.5]};
const teamLines = [0.5,1.5,2.5];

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

export function leagueTotals(rows,period) {
  const scores = rows.flatMap(row => row.scores[period] ? [sum(row.scores[period])] : []);
  return {n:scores.length,total:mean(scores),team:mean(scores.map(total => total/2)),
    parity:distribution(scores,2,total => total%2)};
}

export function periodStats(rows,side,period,nba) {
  const samples = rows.flatMap(row => {
    const source = row.scores[period];
    if (!source) return [];
    const pair = oriented(source,side(row));
    return [{pair,total:sum(pair),delta:pair[0]-pair[1]}];
  });
  const totals = samples.map(row => row.total);
  const points = samples.map(row => row.pair[0]);
  const allowed = samples.map(row => row.pair[1]);
  const thresholds = (values,lines) => lines.map(line =>
    [line,distribution(values,3,value => comparison(value-line))]);
  return {
    n:samples.length, for:mean(points), against:mean(allowed),
    delta:mean(samples.map(row => row.delta)), total:mean(totals), median:median(totals),
    result:distribution(samples,3,({delta}) => comparison(delta)),
    margin:distribution(samples,nba ? 7 : 5,({delta}) => band(delta,nba ? [-11,-6,-1,0,5,10] : [-2,-1,0,1])),
    totals:distribution(totals,nba ? 5 : period === 'full' ? 6 : 4,value =>
      nba ? band(value,period === 'reg' || period === 'final' ? [199,214,229,244] :
        period.startsWith('half') ? [99,109,119,129] : [49,54,59,64]) : Math.min(value,period === 'full' ? 5 : 3)),
    parity:distribution(totals,2,value => value%2),
    teamParity:distribution(points,2,value => value%2),
    againstParity:distribution(allowed,2,value => value%2),
    ...(nba ? {
      ...Object.fromEntries([['teamScores',points],['againstScores',allowed]].map(([key,values]) => [
        key,distribution(values,5,value => band(value,period === 'reg' || period === 'final' ? [99,109,119,129] :
          period.startsWith('half') ? [44,49,54,59] : [19,24,29,34])),
      ])),
      winning:distribution(samples,13,({delta}) => delta === 0 ? 6 :
        delta > 0 ? Math.min(5,Math.floor((delta-1)/5)) : 7+Math.min(5,Math.floor((-delta-1)/5))),
      close:distribution(samples,3,({delta}) => band(Math.abs(delta),[5,10])),
    } : {
      thresholds:thresholds(totals,footballLines[period]),
      teamThresholds:thresholds(points,teamLines),
      againstThresholds:thresholds(allowed,teamLines),
      both:distribution(samples,2,({pair}) => Number(pair.every(x => x > 0))),
      clean:distribution(samples,2,({pair}) => Number(pair[1] === 0)),
      noScore:distribution(samples,2,({pair}) => Number(pair[0] === 0)),
    }),
  };
}

const transition = (rows,side,to) => distribution(rows,9,row => {
  const {half1,[to]:full} = row.scores;
  const i = side(row), sign = i ? -1 : 1;
  if (half1 && full) return 3*comparison(sign*(half1[0]-half1[1])) + comparison(sign*(full[0]-full[1]));
});

const correctScores = ['0:0','1:0','0:1','1:1','2:0','0:2','2:1','1:2','2:2','3:0','0:3','3:1','1:3'];
export {correctScores};

export function footballStats(rows,key) {
  const side = row => teamSide(row,key);
  return {
    periods:Object.fromEntries(footballPeriods.map(period => [period,periodStats(rows,side,period,false)])),
    transition:transition(rows,side,'full'),
    correct:distribution(rows,correctScores.length+1,row => {
      const index = correctScores.indexOf(row.score.join(':'));
      return index < 0 ? correctScores.length : index;
    }),
    moreGoals:distribution(rows,3,row => row.scores.half1 ? comparison(sum(row.scores.half1)-sum(row.scores.half2)) : null),
    firstGoal:distribution(rows,3,row => row.firstGoal === key ?
      comparison(row.score[side(row)]-row.score[1-side(row)]) : null),
    firstAllowed:distribution(rows,3,row => row.firstGoal === row.teams[1-side(row)] ?
      comparison(row.score[side(row)]-row.score[1-side(row)]) : null),
  };
}

export function highestNbaQuarters(row) {
  if (!row.scores.reg) return [];
  const totals = ['q1','q2','q3','q4'].map(key => sum(row.scores[key]));
  const highest = Math.max(...totals);
  return totals.flatMap((value,i) => value === highest ? [i] : []);
}

export function nbaStats(rows,key,allPeriods = true) {
  const side = row => teamSide(row,key);
  return {
    periods:Object.fromEntries((allPeriods ? nbaPeriods : nbaPeriods.slice(0,2)).map(period =>
      [period,periodStats(rows,side,period,true)])),
    overtime:distribution(rows,2,row => row.scores.reg ? Number(row.periods[0].length > 4) : null),
    ...(allPeriods ? {
      transition:[transition(rows,side,'reg'),transition(rows,side,'final')],
      highest:distribution(rows,5,row => {
        const highest = highestNbaQuarters(row);
        return highest.length > 1 ? 4 : highest[0];
      }),
      race:[0,1,2].map(index => distribution(rows,2,row =>
        [0,1].includes(row.detail?.race?.[index]) ? Number(row.detail.race[index] === 1-side(row)) : null)),
    } : {}),
  };
}
