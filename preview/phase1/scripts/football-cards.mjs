import {cornerPair,sameCornerGame} from './football-corners.mjs';
import {goals} from './football-pregame-sources.mjs';
import {cardLeagueName} from './football-card-fixtures.mjs';

export const cardDirectories = ['football-cards','football-card-lines'];
export const cardKey = (league,eventId) => league+'/'+eventId;
const time = Date.parse;
const sides = ['home','away'];
const cardTypes = new Map([['yellow-card','yellow'],['red-card','red'],['yellow-red-card','red'],
  ['second-yellow-card','red']]);
const eventType = event => event.type?.type;
const sameScore = (a,b) => cornerPair(a) && cornerPair(b) && a.every((n,i) => n === b[i]);
const playIds = event => event.participants?.map(row => String(row.athlete?.id ?? '')) ?? [];
const secondYellow = play => ['yellow-red-card','second-yellow-card'].includes(eventType(play)) ||
  eventType(play) === 'red-card' && /^Second yellow card to\b/i.test(play.text ?? '');
const cardPair = () => ({yellow:[0,0],red:[0,0]});
const sameCards = (a,b) => sameScore(a.yellow,b.yellow) && sameScore(a.red,b.red);

function corroboratesCards(payload,cards) {
  const commentary = payload.commentary ?? [];
  if (!/^Match ends\b/i.test(commentary.at(-1)?.text ?? '')) return false;
  const entries = commentary.flatMap(({play}) => play && cardTypes.has(eventType(play)) ? [play] : []);
  const byId = new Map(entries.map(play => [play.id,play]));
  return byId.size === cards.length && cards.every(play => {
    const other = byId.get(play.id);
    const athlete = play.participants?.[0]?.athlete, corroboration = other?.participants?.[0]?.athlete;
    const samePlayer = athlete?.id && corroboration?.id ? athlete.id === corroboration.id :
      athlete?.displayName && athlete.displayName === corroboration?.displayName;
    return samePlayer && other.period?.number === play.period.number &&
      other.wallclock === play.wallclock && eventType(other) === eventType(play) && secondYellow(play) === secondYellow(other);
  });
}

function cardEvents(payload,teams,stats,competitors) {
  const plays = payload.keyEvents ?? [];
  const whistle = plays.findIndex(play => eventType(play) === 'end-regular-time');
  const end = time(plays[whistle]?.wallclock);
  const commentary = payload.commentary ?? [];
  const close = commentary.findIndex(row => eventType(row.play ?? {}) === 'end-regular-time' ||
    /^Second Half ends\b/i.test(row.text ?? ''));
  const postWhistle = close >= 0 && /^Match ends\b/i.test(commentary.at(-1)?.text ?? '') ?
    commentary.slice(close+1).flatMap(({play}) => play && cardTypes.has(eventType(play)) ? [play] : []) : [];
  const postIds = new Set(postWhistle.map(play => play.id));
  const beforeWhistle = play => !postIds.has(play.id) && !play.shootout && play.period?.number <= 2 &&
    (time(play.wallclock) < end || time(play.wallclock) === end && plays.indexOf(play) < whistle);
  const cards = plays.filter(play => cardTypes.has(eventType(play)));
  for (const play of postWhistle) {
    if (cards.some(card => card.id === play.id)) continue;
    const label = play.team?.displayName;
    const side = label && competitors.find(row => row?.team?.displayName === label);
    if (side) cards.push({...play,team:side.team});
  }
  if (!Number.isFinite(end) || new Set(cards.map(play => play.id)).size !== cards.length ||
      cards.some(play => !play.id || !Number.isFinite(time(play.wallclock)) ||
        ![1,2,3,4,5].includes(play.period?.number) || !teams.includes(String(play.team?.id)))) return null;
  const counts = cardPair(), regulation = cardPair();
  const dismissals = [0,0];
  for (const play of cards) {
    const type = cardTypes.get(eventType(play)), side = teams.indexOf(String(play.team.id));
    counts[type][side]++;
    if (beforeWhistle(play)) regulation[type][side]++;
    if (secondYellow(play)) {
      dismissals[side]++;
      counts.yellow[side]++;
      if (beforeWhistle(play)) regulation.yellow[side]++;
    }
  }
  // ESPN usually removes both yellows of a second-yellow dismissal from the box score.
  const boxCompatible = [0,1,2].some(omitted => sameCards({...counts,
    yellow:counts.yellow.map((n,i) => n-omitted*dismissals[i])},stats));
  if (!boxCompatible && !(cards.length && corroboratesCards(payload,cards))) return null;
  return {end,regulation,cards,beforeWhistle};
}

// Bookings count cards for players on the pitch. Require the complete card and substitution timeline.
function marketBookings(payload,teams,events) {
  if (!events) return undefined;
  const substitutions = (payload.keyEvents ?? []).filter(play => eventType(play) === 'substitution' && !play.shootout);
  const timeline = [...events.cards,...substitutions]
    .filter(events.beforeWhistle)
    .sort((a,b) => time(a.wallclock)-time(b.wallclock) || Number(a.id)-Number(b.id));
  const counts = [0,0];
  for (const [i,team] of teams.entries()) {
    const roster = payload.rosters?.find(row => String(row.team?.id) === team)?.roster;
    const active = new Set(roster?.filter(row => row.starter === true).map(row => String(row.athlete?.id ?? '')));
    if (active.size !== 11 || active.has('') || roster.filter(row => row.subbedIn).length !==
        substitutions.filter(play => String(play.team?.id) === team).length) return undefined;
    const yellow = new Set();
    for (const play of timeline.filter(play => String(play.team?.id) === team)) {
      const [player,replaced] = playIds(play);
      if (!player) return undefined;
      if (eventType(play) === 'substitution') {
        if (!replaced || !active.delete(replaced) || active.has(player)) return undefined;
        active.add(player);
      } else if (active.has(player)) {
        if (cardTypes.get(eventType(play)) === 'red') {
          counts[i] += 2;
          active.delete(player);
        } else if (!yellow.has(player)) {
          counts[i]++;
          yellow.add(player);
        }
      } else if (!roster.some(row => String(row.athlete?.id) === player)) {
        if (!/\b(?:manager|coach|staff)\b/i.test(play.text ?? '')) return undefined;
      }
    }
  }
  return counts;
}

export function parseCardSummary(payload,key,fixture,season,observedAt) {
  const [league,eventId] = key.split('/');
  const header = payload?.header;
  const game = header?.competitions?.find(row => String(row.id) === eventId);
  const status = game?.status?.type;
  const extended = /^(?:STATUS_)(?:FINAL_AET|FULL_TIME_ET|AFTER_EXTRA_TIME|EXTRA_TIME_COMPLETE|FINAL_PEN|FULL_TIME_PEN|FULL_PEN|AFTER_PENALTIES|PENALTIES_COMPLETE|PENALTY_SHOOTOUT_COMPLETE)$/.test(status?.name);
  if (!cardLeagueName(league) || String(header?.id) !== eventId || Number(header?.season?.year) !== (fixture.espnSeason ?? season) ||
      status?.completed !== true || (status.name !== 'STATUS_FULL_TIME' && !extended) ||
      !(time(game?.date) < time(observedAt))) return null;
  const competitors = sides.map(side => game.competitors?.find(row => row.homeAway === side));
  const teams = competitors.map(row => String(row?.team?.id ?? ''));
  const score = competitors.map(row => goals(row?.score));
  const identity = {start:game.date,teams};
  if (!sameCornerGame(fixture,identity) || !sameScore(score,fixture.score) &&
      !(extended && cornerPair(fixture.shootout) && sameScore(score,fixture.score.map((n,i) => n+fixture.shootout[i])))) return null;
  const values = {};
  for (const [key,name] of Object.entries({yellow:'yellowCards',red:'redCards',fouls:'foulsCommitted'})) {
    const pair = teams.map(team => {
      const boxes = payload.boxscore?.teams?.filter(row => String(row.team?.id) === team);
      const stats = boxes?.length === 1 && boxes[0].statistics?.filter(stat => stat.name === name);
      return stats?.length === 1 ? goals(stats[0].displayValue) : null;
    });
    if (cornerPair(pair)) values[key] = pair;
  }
  const events = cardEvents(payload,teams,values,competitors);
  const hasExtraTime = extended || fixture.extended || game.status.period > 2;
  if (!events && (hasExtraTime || !values.yellow || !values.red)) return null;
  const endedAt = [fixture.endedAt,game.endDate,new Date(events?.end ?? 0).toISOString()]
    .find(value => time(value) > time(fixture.start) && time(value) <= time(observedAt));
  const bookings = marketBookings(payload,teams,events);
  const {fouls} = values;
  const {yellow,red} = events?.regulation ?? values;
  return {eventId,league,start:fixture.start,teams,yellow,red,...(!hasExtraTime && fouls ? {fouls} : {}),
    ...(endedAt ? {endedAt} : {}),...(bookings ? {bookings} : {})};
}

// The scoreboard can supply listed incidents when the full summary is unavailable.
export function scoreboardIncidentCards(game,fixture) {
  const details = game?.details;
  if (!Array.isArray(details) || !details.some(row => row.yellowCard || row.redCard)) return null;
  const yellow = [0,0], red = [0,0];
  for (const event of details.filter(row => row.yellowCard || row.redCard)) {
    if (event.shootout) continue;
    const side = fixture.teams.indexOf(String(event.team?.id));
    if (side < 0) return null;
    if (fixture.extended) {
      const minute = /^(\d{1,3})'/.exec(event.clock?.displayValue);
      if (!minute) return null;
      if (Number(minute[1]) > 90) continue;
    }
    if (event.redCard) {
      red[side]++;
      if (event.yellowCard || secondYellow(event)) yellow[side]++;
    }
    else yellow[side]++;
  }
  const fouls = fixture.teams.map(id => {
    const team = game.competitors?.find(row => String(row.team?.id) === id);
    return goals(team?.statistics?.find(stat => stat.name === 'foulsCommitted')?.displayValue);
  });
  return {yellow,red,...(!fixture.extended && cornerPair(fouls) ? {fouls} : {}),cardsSource:'espn-scoreboard'};
}
