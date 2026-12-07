import catalog from '../data/player-names.json' with { type:'json' };

export function playerNameKey(name) {
  return name.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

export function playerNameIndex(teams) {
  const index = new Map();
  for (const [id,names] of Object.entries(teams)) {
    if (!/^\d+$/.test(id) || !names || typeof names !== 'object' || Array.isArray(names)) {
      throw new Error('傷停球員譯名隊伍格式無效：' + id);
    }
    const entries = new Map();
    for (const [name,translation] of Object.entries(names)) {
      const key = playerNameKey(name);
      if (!key || typeof translation !== 'string' || !translation.trim() ||
          (entries.has(key) && entries.get(key) !== translation)) {
        throw new Error('傷停球員譯名無效或重複衝突：' + id + ' ' + name);
      }
      entries.set(key,translation);
    }
    index.set(id,entries);
  }
  return index;
}

const names = playerNameIndex(catalog.football);

export function localizedInjuries(rows, team, missing) {
  return rows?.map(row => {
    if (/\p{Script=Han}/u.test(row.name ?? '') && !/\p{Script=Latin}/u.test(row.name)) return row;
    if (!row.name?.trim()) return row;
    const key = playerNameKey(row.name);
    const translation = names.get(String(team.id))?.get(key);
    if (translation) return { ...row, name:translation };
    missing?.set(team.id + '/' + key, team.name + '・' + row.name + (row.id ? '（編號 ' + row.id + '）' : ''));
    return row;
  }) ?? null;
}
