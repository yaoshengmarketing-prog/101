import {readFile, writeFile, rename} from 'node:fs/promises';
import {join} from 'node:path';

export const resultFields = ['played','wins','draws','losses','pointsFor','pointsAgainst'];

export function compareResults(games, standings, pending = new Set()) {
  const totals = new Map(standings.map(({team}) => [team.id,Object.fromEntries(resultFields.map(field => [field,0]))]));
  for (const {teams,score} of games) {
    if (!teams.every(id => totals.has(id))) continue;
    for (const [side,id] of teams.entries()) {
      const team = totals.get(id), scored = score[side], allowed = score[1-side];
      team.played++;
      team[scored > allowed ? 'wins' : scored < allowed ? 'losses' : 'draws']++;
      team.pointsFor += scored;
      team.pointsAgainst += allowed;
    }
  }
  const checked = standings.filter(({team}) => !pending.has(team.id));
  const mismatches = checked.flatMap(row => {
    const ours = totals.get(row.team.id);
    return resultFields.filter(field => ours[field] !== row[field]).map(field =>
      ({team:row.team.name,teamId:row.team.id,field,ours:ours[field],theirs:row[field]}));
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
    const before = archive[key]?.score;
    if (!store(archive,game)) continue;
    const after = archive[key].score;
    if (!before) backfilled.push(key);
    else if (before.some((value,i) => after[i] !== value)) corrected.push({key,before,after});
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
