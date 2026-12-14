import format from '../assets/format.js';
import {hasPendingTeam, isKnownNbaTeam, nbaTeamKey} from './sports.mjs';
import '../assets/nba-tabs.js';

export const {meetingRecord} = format;
const {localizePlayer, playerKey, minuteValue, chineseName} = globalThis.Phase1NbaTabs;
const timestamp = value => typeof value === 'number' ? value : new Date(value ?? NaN).getTime();
const natural = value => Number.isInteger(value) && value >= 0;

export function nbaMeetings(games, awayKey, homeKey, kickoff, {excludeId, asOf = kickoff} = {}) {
  const cut = Math.min(timestamp(kickoff),timestamp(asOf));
  if (!awayKey || !homeKey || awayKey === homeKey) return [];
  return Object.entries(games ?? {}).flatMap(([id,row]) => {
    const {start,endedAt,teams,totals,status} = row;
    if (id === String(excludeId) || !(timestamp(start) < cut) ||
        endedAt !== undefined && !(timestamp(endedAt) < cut) ||
        status !== undefined && status !== 'final' ||
        !Array.isArray(teams) || teams.length !== 2 || !teams.includes(awayKey) || !teams.includes(homeKey)) return [];
    const score = [totals?.[0]?.[0],totals?.[1]?.[0]];
    return score.every(natural) ? [{id,start,teams,score}] : [];
  }).sort((a,b) => timestamp(a.start) - timestamp(b.start));
}

function averageMinutes(games, cut) {
  const byTeam = new Map();
  for (const row of Object.values(games ?? {})) {
    if (!(timestamp(row.start) < cut) || row.endedAt !== undefined && !(timestamp(row.endedAt) < cut)) continue;
    for (const [side,key] of row.teams.entries()) {
      if (!byTeam.has(key)) byTeam.set(key,new Map());
      const players = byTeam.get(key);
      for (const [id,line] of Object.entries(row.box?.players?.[side] ?? {})) {
        const seconds = line?.[0] ? minuteValue(line[0]) : NaN;
        if (!Number.isFinite(seconds) || seconds <= 0) continue;
        const record = players.get(id) ?? {seconds:0,games:0};
        record.seconds += seconds;
        record.games++;
        players.set(id,record);
      }
    }
  }
  return byTeam;
}

export async function captureNbaCardNotes(games, seasonOf, loadArchive, loadPlayerNames, asOf) {
  const eligible = games.filter(game => game.pregame && typeof game.pregame === 'object' &&
    (game.sport ?? game.league ?? 'nba') === 'nba' && !hasPendingTeam(game) &&
    [game.away?.key,game.home?.key].every(key => isKnownNbaTeam(nbaTeamKey(key))) &&
    game.away.key !== game.home.key && game.timeValid !== false && Number.isFinite(timestamp(game.start)) &&
    !['cancelled','postponed','abandoned'].includes(game.status));
  if (!eligible.length) return;
  const playerNames = await loadPlayerNames();
  for (const [season,fixtures] of Map.groupBy(eligible,game => seasonOf(game.start))) {
    const archive = await loadArchive(season);
    const localize = localizePlayer(archive,playerNames);
    const ids = new Map();
    for (const [id,name] of Object.entries(archive?.players ?? {})) {
      ids.set(playerKey(name),id);
      if (playerNames?.[id]) ids.set(playerKey(playerNames[id]),id);
    }
    const byCut = new Map();
    for (const game of fixtures) {
      const keys = [game.away.key,game.home.key];
      const kickoff = Date.parse(game.start), cut = Math.min(kickoff,timestamp(asOf ?? kickoff));
      if (archive) game.pregame.nbaMeetings = {
        rows:nbaMeetings(archive.games,...keys,kickoff,{excludeId:game.id,asOf:cut})
      };
      if (!archive && Object.hasOwn(game.pregame,'nbaOut')) continue;
      const injuries = keys.map((_,i) => game.pregame.sides?.[i]?.injuries?.value);
      if (injuries.every(rows => !Array.isArray(rows))) continue;
      if (!byCut.has(cut)) byCut.set(cut,averageMinutes(archive?.games,cut));
      const minutes = byCut.get(cut);
      const out = injuries.map(rows => Array.isArray(rows) ? rows.filter(row => row.status === '缺陣') : null);
      // 依場均分鐘排出缺陣球員，取前兩位。沒有中文名的球員改列英文姓氏，讓讀者至少知道是誰；
      // 不再因為前面的球員沒有中文名就停住或只寫人數。
      const surname = english => {
        const parts = String(english ?? '').trim().split(/\s+/).filter(Boolean)
          .filter(part => !/^(?:jr\.?|sr\.?|ii|iii|iv|v)$/i.test(part));
        return parts.at(-1) ?? '';
      };
      const names = out.map((rows,i) => (rows ?? []).map(row => {
        const id = row.id ?? ids.get(playerKey(row.name));
        const name = localize(row.name,{id});
        const record = minutes.get(keys[i])?.get(String(id));
        const chinese = chineseName(name) && !/^姓名(?:未對照|尚未收錄|尚未提供)$/.test(name);
        const english = /\p{Script=Latin}/u.test(row.name ?? '') ? row.name : archive?.players?.[id];
        return {name:chinese ? name : surname(english),average:record ? record.seconds / record.games : -1};
      }).filter(row => row.name).sort((a,b) => b.average - a.average).slice(0,2).map(row => row.name));
      game.pregame.nbaOut = {names,counts:out.map(rows => rows?.length ?? null)};
    }
  }
}
