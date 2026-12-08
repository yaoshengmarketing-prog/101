import names from '../data/football-referee-names.json' with {type:'json'};
import {domesticCardLeagues} from './football-card-fixtures.mjs';
import {playerNameKey} from './football-player-names.mjs';

const japanese = name => /^\p{Script=Han}+(?: +\p{Script=Han}+)*$/u.test(name);
const nameKey = name => playerNameKey(japanese(name) ? name.replaceAll(' ','') : name);
const translations = new Map();
const aliases = new Map();
const domesticLeagues = new Map();
for (const [name,{zh,also = [],domestic}] of Object.entries(names)) {
  const key = nameKey(name);
  if (!key || !/\p{Script=Han}/u.test(zh) || /\p{Script=Latin}/u.test(zh) || translations.has(key)) {
    throw new Error('主裁譯名無效：' + name);
  }
  translations.set(key,zh);
  if (domestic != null) {
    if (!domesticCardLeagues.has(domestic)) throw new Error('主裁國內聯賽無效：' + name);
    domesticLeagues.set(key,domestic);
  }
  for (const alias of also) {
    const aliasKey = nameKey(alias);
    if (!aliasKey || aliases.has(aliasKey) && aliases.get(aliasKey) !== key) throw new Error('主裁別名無效：' + alias);
    aliases.set(aliasKey,key);
  }
}

export function footballReferee(name) {
  if (typeof name !== 'string') return null;
  const original = name.trim().replace(/\s+/gu,' ');
  if (!/\p{L}/u.test(original) || /^(?:TBA|TBD|unassigned|to be announced|未定|未公布)$/i.test(original)) return null;
  const normalized = nameKey(original);
  return {name:original,key:aliases.get(normalized) ?? normalized};
}

export function localizedReferee(referee) {
  if (!referee || footballReferee(referee.name)?.key !== referee.key) return null;
  if (/^\p{Script=Han}+(?: \p{Script=Han}+)*$/u.test(referee.name)) return referee.name;
  return translations.get(referee.key) ?? null;
}

export const refereeDomesticLeague = referee => domesticLeagues.get(referee.key);
