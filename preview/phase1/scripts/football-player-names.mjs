import catalog from '../data/player-names.json' with { type:'json' };

export function playerNameKey(name, { stripSuffix = true } = {}) {
  const key = name.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  return stripSuffix ? key.replace(/ (?:jr|sr|ii|iii|iv|v)$/, '') : key;
}

export function playerNameIndex(teams) {
  const index = new Map();
  for (const [id,names] of Object.entries(teams)) {
    if (!/^\d+$/.test(id) || !names || typeof names !== 'object' || Array.isArray(names)) {
      throw new Error('傷停球員譯名隊伍格式無效：' + id);
    }
    index.set(id,indexNames(names,{ teamId:id }));
  }
  return index;
}

function indexNames(names, { teamId } = {}) {
  const isNba = teamId === undefined;
  const index = new Map();
  for (const [name,translation] of Object.entries(names)) {
    const key = playerNameKey(name,{ stripSuffix:isNba });
    if (!key || typeof translation !== 'string' || !translation.trim() ||
        (isNba && !han.test(translation)) || (index.has(key) && index.get(key) !== translation)) {
      throw new Error('球員譯名無效或重複衝突：' + (isNba ? name : teamId + ' ' + name));
    }
    index.set(key,translation);
  }
  return index;
}

const han = /\p{Script=Han}/u;
const nbaNames = indexNames(catalog.nba);
const names = playerNameIndex(catalog.football);

export function localizedInjuries(rows, team, missing) {
  return rows?.map(row => {
    const key = playerNameKey(row.name,{ stripSuffix:false });
    const translation = names.get(String(team.id))?.get(key);
    if (translation) return { ...row, name:translation };
    missing?.set(team.id + '/' + key, team.name + '・' + row.name);
    return row;
  }) ?? null;
}

export function localizedNbaName(english, missing, team) {
  // 已保存的賽前資料可能已經完成譯名。
  if (han.test(english)) return english;
  const key = playerNameKey(english);
  const translation = nbaNames.get(key);
  if (translation) return translation;
  const prefix = team?.name ? team.name + '・' : '';
  missing?.set((team?.key ?? team?.id ?? prefix) + '/' + key,prefix + english);
  return english;
}

export function localizedNbaList(rows, team, missing) {
  return rows?.map(row => typeof row === 'string' ? localizedNbaName(row,missing,team)
    : { ...row, name:localizedNbaName(row.name,missing,team) }) ?? null;
}
