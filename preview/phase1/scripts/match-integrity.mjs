import {readFile, writeFile, rename} from 'node:fs/promises';
import {join} from 'node:path';
import {day, shift} from './sports.mjs';

export const resultFields = ['played','wins','draws','losses','pointsFor','pointsAgainst'];
const hour = 3600000;

export function integrityDue(checkedAt, now) {
  return new Date(+now + 8 * hour).getUTCHours() >= 14 &&
    (!Number.isFinite(Date.parse(checkedAt)) || day(checkedAt) !== day(now));
}

export function recentResultStart(now, value = 7) {
  const days = Number(value);
  return Date.parse(shift(day(now),1 - (Number.isInteger(days) && days >= 1 && days <= 31 ? days : 7)) +
    'T00:00:00+08:00');
}

export function pendingResultTeams(games, now, duration = 2 * hour) {
  return new Set(games.filter(game => {
    if (game.status === 'live') return true;
    const start = Date.parse(game.start), end = Date.parse(game.endedAt);
    return ['final','scheduled'].includes(game.status) && start <= now &&
      now - (Number.isFinite(end) ? end : start + duration) < 3 * hour;
  }).flatMap(game => game.teams));
}

export function resultTotals(games, standings) {
  const totals = new Map(standings.map(({team}) => [team.id,Object.fromEntries(
    [...resultFields,'overtimeLosses','shootoutLosses'].map(field => [field,0]))]));
  for (const {teams,score,finish} of games) {
    if (!teams.every(id => totals.has(id))) continue;
    for (const [side,id] of teams.entries()) {
      const team = totals.get(id), scored = score[side], allowed = score[1-side];
      team.played++;
      const extraLoss = scored < allowed && (finish === 'overtime' || finish === 'shootout');
      team[scored > allowed ? 'wins' : scored === allowed ? 'draws' : extraLoss ? 'overtimeLosses' : 'losses']++;
      if (extraLoss && finish === 'shootout') team.shootoutLosses++;
      team.pointsFor += scored;
      team.pointsAgainst += allowed;
    }
  }
  return totals;
}

export function compareResults(games, standings, pending = new Set(), fields = resultFields) {
  return compareResultTotals(resultTotals(games,standings),standings,pending,fields);
}

export function compareResultTotals(totals, standings, pending, fields) {
  const checked = standings.filter(({team}) => !pending.has(team.id));
  const mismatches = checked.flatMap(row => {
    const ours = totals.get(row.team.id);
    return fields.filter(field => ours?.[field] !== row[field]).map(field =>
      ({team:row.team.name,teamId:row.team.id,field,ours:ours?.[field] ?? null,theirs:row[field]}));
  });
  return {
    teams:standings.length, checked:checked.length, deferred:standings.length - checked.length,
    missing:mismatches.filter(row => row.field === 'played' && row.ours < row.theirs)
      .map(({team,teamId,ours,theirs}) => ({team,teamId,games:theirs - ours})),
    mismatches
  };
}

export function repairResults(archive, games, {keyFor, store}) {
  const backfilled = [], corrected = [];
  for (const game of games) {
    const key = keyFor(game);
    const previous = archive[key];
    const before = previous?.score;
    if (!store(archive,game)) continue;
    const {score:after,finish} = archive[key];
    if (!before) backfilled.push(key);
    else if (previous.finish !== finish || before.some((value,i) => after[i] !== value)) {
      corrected.push({key,before,after,...(previous.finish !== finish ? {beforeFinish:previous.finish,afterFinish:finish} : {})});
    }
  }
  return {backfilled,corrected};
}

export async function writeJsonAtomic(file, value, space) {
  const temporary = file + '.' + process.pid + '.tmp';
  await writeFile(temporary,JSON.stringify(value,null,space) + '\n');
  await rename(temporary,file);
}

export async function writeIntegrityStatus(dataDir, sport, result) {
  const file = join(dataDir,'status.json');
  const status = JSON.parse(await readFile(file,'utf8'));
  status.integrity = {...status.integrity,[sport]:result};
  await writeJsonAtomic(file,status);
}
