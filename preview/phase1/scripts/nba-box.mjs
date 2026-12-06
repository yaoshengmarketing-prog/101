// 方括號中的球隊順序一律為客隊、主隊。球員列依序是出場分鐘、先發、得分、助攻、籃板、
// 三分命中、投籃出手、三分出手。明確未出賽用 null，無法判定的球員完全不填。
const natural = value => Number.isInteger(value) && value >= 0;
const integer = value => /^\d+$/.test(String(value ?? '')) ? Number(value) : NaN;
const minutes = value => typeof value === 'string' && /^\d+(?::[0-5]\d)?$/.test(value);
const madeAttempted = value => typeof value === 'string' && /^\d+-\d+$/.test(value) ? value.split('-').map(Number) : [];
const fieldGoals = 'fieldGoalsMade-fieldGoalsAttempted';
const threes = 'threePointFieldGoalsMade-threePointFieldGoalsAttempted';
const freeThrows = 'freeThrowsMade-freeThrowsAttempted';

function validPlayer(row) {
  return row === null || Array.isArray(row) && row.length === 8 && minutes(row[0]) &&
    typeof row[1] === 'boolean' && row.slice(2).every(natural) && row[5] <= row[7] && row[7] <= row[6];
}

export function parseNbaBox(box, teamIds) {
  const names = {};
  const players = teamIds.map(teamId => {
    const stats = box?.players?.find(group => group.team?.id === teamId)?.statistics ?? [];
    const result = {};
    for (const table of stats) {
      const keys = table.keys ?? table.names;
      if (!Array.isArray(keys)) continue;
      for (const row of table.athletes ?? []) {
        const {id,displayName} = row.athlete ?? {};
        if (!/^\d+$/.test(id ?? '') || typeof displayName !== 'string' || !displayName.trim()) continue;
        const stat = key => row.stats?.[keys.indexOf(key)];
        const [threeMade,threeAttempts] = madeAttempted(stat(threes));
        const [,attempts] = madeAttempted(stat(fieldGoals));
        const line = row.didNotPlay === true ? null : row.didNotPlay === false ?
          [stat('minutes'),row.starter,integer(stat('points')),integer(stat('assists')),integer(stat('rebounds')),
            threeMade,attempts,threeAttempts] : undefined;
        if (!validPlayer(line) || Object.hasOwn(result,id)) continue;
        result[id] = line;
        names[id] = displayName;
      }
    }
    return Object.keys(result).length ? result : null;
  });

  // 進攻籃板延續原回合。這四項原始量留到顯示時計算共享的比賽回合數。
  const teams = teamIds.map(teamId => {
    const rows = box?.teams?.find(group => group.team?.id === teamId)?.statistics ?? [];
    const stat = key => rows.find(row => row.name === key)?.displayValue;
    const row = [madeAttempted(stat(fieldGoals))[1],madeAttempted(stat(freeThrows))[1],
      integer(stat('offensiveRebounds')),integer(stat('totalTurnovers'))];
    return validTeam(row) ? row : null;
  });
  return {box:{players,teams},names};
}

const validTeam = row => row === null || Array.isArray(row) && row.length === 4 &&
  row.every(natural) && row[0] >= row[2] && row[0] - row[2] + row[1] + row[3] > 0;
const pair = (rows,check) => Array.isArray(rows) && rows.length === 2 && rows.every(check);
export function validNbaBox(box, hasPlayer) {
  const playerTeam = row => row === null || row && typeof row === 'object' && !Array.isArray(row) &&
    Object.keys(row).length > 0 && Object.entries(row).every(([id,stats]) => hasPlayer(id) && validPlayer(stats));
  return box && pair(box.teams,validTeam) && pair(box.players,playerTeam) &&
    Object.keys(box.players[0] ?? {}).every(id => !Object.hasOwn(box.players[1] ?? {},id));
}
