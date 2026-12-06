import { easternDay, hasPendingTeam, nbaTeamKey } from './sports.mjs';

const dayMs = 86400000;
const minuteMs = 60000;
const sides = ['away','home'];
const started = new Set(['live','final']);
const skipped = new Set(['postponed','cancelled']);
const dayIndex = start => Date.parse(easternDay(start)) / dayMs;

export function nbaScheduleMonths(from, through) {
  const months = [];
  const [year,month] = from.split('-').map(Number);
  for (let cursor = new Date(Date.UTC(year,month - 1,1)); cursor.toISOString().slice(0,7) <= through.slice(0,7);
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)) months.push(cursor.toISOString().slice(0,7));
  return months;
}

export function nbaScheduleIndex(lists) {
  const games = new Map(), byId = new Map();
  for (const game of lists.flat()) {
    if (game.exhibition || !Number.isFinite(Date.parse(game.start))) continue;
    const key = hasPendingTeam(game) ? game.id : [easternDay(game.start),game.away.key,game.home.key].join('|');
    const prior = games.get(key);
    if (prior && started.has(prior.status) && game.status === 'scheduled') continue;
    const previousKey = byId.get(game.id);
    const previous = games.get(previousKey);
    if (previous?.id === game.id && previousKey !== key) {
      if (!hasPendingTeam(previous) && hasPendingTeam(game)) continue;
      games.delete(previousKey);
    }
    games.set(key,game);
    byId.set(game.id,key);
  }
  const byTeam = new Map();
  for (const game of [...games.values()].sort((a,b) => Date.parse(a.start) - Date.parse(b.start))) {
    for (const side of sides) {
      const team = game[side];
      if (team.pending) continue;
      if (!byTeam.has(team.key)) byTeam.set(team.key,[]);
      byTeam.get(team.key).push({id:game.id, start:Date.parse(game.start), date:dayIndex(game.start),
        side:game.neutralSite || game.cupFinal ? null : side, status:game.status,
        unresolved:game.timeValid === false || hasPendingTeam(game)});
    }
  }
  return byTeam;
}

export function nbaRest(game, index, now, { from, seasonStart }) {
  if (hasPendingTeam(game) || game.timeValid === false || game.exhibition || skipped.has(game.status)) return null;
  const start = Date.parse(game.start), date = dayIndex(game.start), coverage = Date.parse(from) / dayMs;
  const teams = sides.map(side => {
    const venue = game.neutralSite || game.cupFinal ? null : side;
    const prior = (index.get(game[side].key) ?? []).filter(row => row.id !== game.id && row.start < start &&
      row.date >= coverage && !skipped.has(row.status)).toReversed();
    const unverified = row => row.unresolved || !started.has(row.status) && !(row.status === 'scheduled' && row.start > now);
    const previous = prior[0];
    if (!previous || unverified(previous)) return null;
    const days = date - previous.date - 1;
    if (days < 0) return null;
    const thirdGame = prior[1];
    const fourInFive = prior[2];
    const stop = prior.findIndex(row => row.side !== venue || unverified(row));
    const continuous = venue && (stop === -1 ? from === seasonStart : !unverified(prior[stop]));
    const streak = continuous ? (stop === -1 ? prior.length : stop) + 1 : 1;
    return { days, ...(thirdGame && !unverified(thirdGame) && date - thirdGame.date <= 3 ? {threeInFour:true} : {}),
      ...(fourInFive && prior.slice(1,3).every(row => !unverified(row)) && date - fourInFive.date <= 4 ? {fourInFive:true} : {}),
      ...(streak >= 2 ? {streak} : {}) };
  });
  if (teams.every(side => !side)) return null;
  const difference = teams.every(Boolean) ? teams[1].days - teams[0].days : 0;
  return {teams, ...(difference ? {difference} : {})};
}

export const nbaLineupUrl = date => `https://stats.nba.com/js/data/leaders/00_daily_lineups_${date.replaceAll('-','')}.json`;

function five(names) {
  const list = names.map(name => typeof name === 'string' ? name.trim() : '').filter(Boolean);
  return list.length === 5 && new Set(list.map(nbaPlayerKey)).size === 5 ? list : null;
}

// 只在上游先發位置能唯一辨識時標出中鋒，沿用原有名單欄位。
function withCenter(players, confirmed, positions, ids = []) {
  const exact = players.filter((_,i) => /^(?:c|center)$/i.test(positions[i] ?? ''));
  const hybrid = players.filter((_,i) => /^(?:[fg][-\/]c|c[-\/][fg])$/i.test(positions[i] ?? ''));
  const centers = exact.length ? exact : hybrid;
  const [center] = centers.length === 1 ? centers : [];
  const centerId = ids[players.indexOf(center)];
  return {players,confirmed,...(center ? {center} : {}),...(/^\d+$/.test(centerId ?? '') ? {centerId} : {})};
}

export function officialNbaStarters(payload, game) {
  if (!Array.isArray(payload?.games)) throw new Error('找不到 NBA 每日先發列表');
  const matches = payload.games.filter(row => sides.every(side =>
    nbaTeamKey(row[side + 'Team']?.teamAbbreviation) === game[side].key));
  if (matches.length !== 1 || matches[0].gameStatus !== 1) return null;
  return sides.map(side => {
    const players = matches[0][side + 'Team']?.players?.filter(row => row.position && row.rosterStatus === 'Active');
    const playersFive = players && five(players.map(player => player.playerName));
    if (!playersFive) return null;
    return withCenter(playersFive,players.every(player => player.lineupStatus === 'Confirmed'),players.map(row => row.position));
  });
}

export function espnNbaStarters(payload, game) {
  if (String(payload?.header?.id) !== game.espnId) throw new Error('ESPN 單場編號不符');
  if (payload.header.competitions?.[0]?.status?.type?.state !== 'pre') return null;
  return sides.map(side => {
    const team = payload.boxscore?.players?.find(row => nbaTeamKey(row.team?.abbreviation) === game[side].key);
    const starters = (team?.statistics ?? []).flatMap(group => (group.athletes ?? [])
      .filter(player => player.starter === true && !player.didNotPlay));
    const players = five(starters.map(row => row.athlete?.displayName));
    return players ? withCenter(players,false,starters.map(row => row.athlete?.position?.abbreviation ?? row.position?.abbreviation),
      starters.map(row => row.athlete?.id)) : null;
  });
}

export function nbaLineup(previous, official, espn) {
  const rows = sides.map((_,i) => {
    const prior = previous?.teams?.[i];
    const source = official?.data?.[i] ? official : espn?.data?.[i] ? espn : null;
    if (!source || prior?.confirmed && !source.data[i].confirmed) return prior ?? null;
    const { players,confirmed,center,centerId } = source.data[i];
    if (prior?.confirmed === confirmed && prior.provenance.source === source.provenance.source &&
        prior.center === center && prior.centerId === centerId && players.every(name => prior.players.includes(name))) return prior;
    return {players,confirmed,...(center ? {center} : {}),...(centerId ? {centerId} : {}),provenance:source.provenance,capturedAt:source.provenance.updatedAt};
  });
  return rows.some(Boolean) ? {teams:rows} : null;
}

export function nbaPlayerKey(name) {
  const key = name.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[.’']/g,'')
    .replace(/\s+(?:jr|sr|ii|iii|iv)$/,'').replace(/[^\p{L}\p{N}]/gu,'');
  return key === 'hansenyang' ? 'yanghansen' : key;
}

const injuryState = rows => new Map(rows.filter(row => row.status).map(row => [nbaPlayerKey(row.name),row]));

export function nbaChanges(games, previousByGame, retained, stamp) {
  const now = Date.parse(stamp);
  const detectedAt = new Date(now + 8 * 60 * minuteMs).toISOString().replace('Z','+08:00');
  const eligible = games.filter(game => game.status === 'scheduled' && game.timeValid !== false &&
    !hasPendingTeam(game) && !game.pregame?.locked && Date.parse(game.start) > now);
  const open = new Map(eligible.map(game => [game.id,game]));
  const fresh = (retained ?? []).filter(row => {
    const game = open.get(row.gameId), at = Date.parse(row.at);
    return game && [game.away.key,game.home.key].includes(row.team) && at <= now && at > now - dayMs;
  });
  const result = [...fresh];
  const identity = row => JSON.stringify([row.gameId,row.team,row.kind,
    ...(row.kind === 'injury' ? [nbaPlayerKey(row.player)] : [])]);
  const last = new Map(fresh.map(row => [identity(row),row]));
  const add = (game, team, kind, change) => {
    const row = { gameId:game.id, team, kind, ...change, at:detectedAt };
    const key = identity(row), prior = last.get(key);
    if (prior && JSON.stringify([prior.from,prior.to]) === JSON.stringify([row.from,row.to])) return;
    last.set(key,row);
    result.push(row);
  };
  for (const game of eligible) {
    const prior = previousByGame.get(game.id);
    if (!prior || prior.locked) continue;
    sides.forEach((side,i) => {
      const team = game[side].key;
      const before = prior.sides?.[i]?.injuries, after = game.pregame.sides?.[i]?.injuries;
      if (before?.provenance?.source && before.provenance.source === after?.provenance?.source &&
          Array.isArray(before.value) && Array.isArray(after.value) &&
          (after.value.length || after.complete === true)) {
        const old = injuryState(before.value), next = injuryState(after.value);
        const available = new Set((after.available ?? []).map(nbaPlayerKey));
        for (const key of new Set([...old.keys(),...next.keys()])) {
          const a = old.get(key), b = next.get(key);
          const from = a?.status ?? null, to = b?.status ?? (available.has(key) ? '可出賽' : null);
          if (from !== to) add(game,team,'injury',{player:(b ?? a).name,from,to});
        }
      }
      const old = prior.lineup?.teams?.[i], next = game.pregame.lineup?.teams?.[i];
      if (old?.provenance?.source && old.provenance.source === next?.provenance?.source) {
        const removed = old.players.filter(player => !next.players.some(name => nbaPlayerKey(name) === nbaPlayerKey(player)));
        const added = next.players.filter(player => !old.players.some(name => nbaPlayerKey(name) === nbaPlayerKey(player)));
        if (removed.length && added.length) add(game,team,'lineup',{from:removed,to:added});
      }
    });
  }
  return result;
}
