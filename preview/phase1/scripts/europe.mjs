import live from '../assets/live.js';
import geography from '../data/europe-venues.json' with { type:'json' };

const teamIds = game => [game.away.id,game.home.id];
const scorePair = value => value?.length === 2 && value.every(n => Number.isInteger(n) && n >= 0);
const played = game => game.status === 'final' && scorePair(game.score);
export const phaseLength = 8;
const fieldSize = 36;
const regular = 'league-phase';
const qualifying = /qualif|prelim/i;
const playoffs = 'knockout-round-playoffs';
const available = game => game.timeValid !== false && !['postponed','cancelled','abandoned','unknown'].includes(game.status);
const sum = (left,right) => left.map((value,i) => value + right[i]);

export function europeanMatch(event, competition, result) {
  const stage = event.season?.slug;
  const status = competition?.status;
  const note = competition?.notes?.find(row => /^[12](?:st|nd) Leg$/i.test(row.headline ?? ''));
  const legValue = Number(competition?.leg?.value ?? competition?.leg ?? note?.headline?.[0]);
  const leg = [1,2].includes(legValue) ? legValue : null;
  const round = Number(event.week?.number ?? competition?.matchday);
  const venue = competition?.venue ?? event.venue;
  const venueId = String(venue?.id ?? '');
  const place = geography.venues[venueId];
  const city = place?.[1] ?? geography.cities[venue?.address?.city];
  const venueName = place?.[0];
  const penalties = scorePair(result.periods?.shootout) ? result.periods.shootout : null;
  const officialTotal = result.tie?.aggregate;
  const extra = result.extended;
  // ESPN 的特殊終場狀態能確認階段，只有一般終場狀態時須有可核對的分段比分。
  const regulation = scorePair(result.regulationScore) && (extra ||
    /^STATUS_FULL_TIME$/i.test(status?.type?.name ?? '') ||
    scorePair(result.periods?.firstHalf) && scorePair(result.periods?.secondHalf));
  return {
    ...(stage ? {stage} : {}),
    ...(leg ? {leg} : {}),
    ...(Number.isInteger(round) && round >= 1 && round <= phaseLength ? {round} : {}),
    ...(competition?.timeValid === false ? {timeValid:false} : {}),
    ...(competition?.neutralSite === true ? {neutralSite:true} : {}),
    ...(city || venueName ? {venue:{id:venueId, ...(city ? {city} : {}), ...(venueName ? {name:venueName} : {})}} : {}),
    ...(leg ? {knockoutScore:{
      regulation:regulation ? result.regulationScore : null,
      extra:extra && scorePair(result.score) && (scorePair(result.periods?.extraTime) ||
        /EXTRA|AET|SHOOTOUT|PENALTIES/i.test(status?.type?.name ?? '')) &&
        (!penalties || result.regulationScore) ? result.score : null,
      penalties:scorePair(penalties) ? penalties : null,
      aggregate:scorePair(officialTotal) ? officialTotal : null,
      ambiguousScore:!!(extra && penalties && !result.regulationScore),
    }} : {}),
  };
}

function teamFixtures(games, id) {
  return games.filter(game => teamIds(game).includes(id));
}

function record(games, id, index, includeNeutral = false) {
  const selected = games.filter(game => played(game) && (includeNeutral || !game.neutralSite) && teamIds(game)[index] === id);
  const row = { played:selected.length, wins:0, draws:0, losses:0, goalsFor:0, goalsAgainst:0 };
  for (const game of selected) {
    const [scored,conceded] = [game.score[index],game.score[1-index]];
    row.goalsFor += scored;
    row.goalsAgainst += conceded;
    row[scored > conceded ? 'wins' : scored === conceded ? 'draws' : 'losses']++;
  }
  return row;
}

export function officialOrder(rows, phaseGames) {
  const final = rows.length === fieldSize && rows.every(row => row.played === phaseLength);
  const byId = new Map(rows.map(row => [row.team.id,row]));
  const scored = rows.map(row => {
    const fixtures = teamFixtures(phaseGames,row.team.id);
    const away = record(fixtures,row.team.id,0,true);
    const confirmed = fixtures.filter(played);
    const complete = confirmed.length === row.played &&
      confirmed.every(game => byId.has(teamIds(game).find(id => id !== row.team.id)));
    const opponents = [...new Set(fixtures.map(game => teamIds(game).find(id => id !== row.team.id)))];
    const opponentTotals = ['points','difference','goalsFor'].map(field =>
      opponents.length === phaseLength && opponents.every(id => Number.isInteger(byId.get(id)?.[field]))
        ? opponents.reduce((total,id) => total + byId.get(id)[field],0) : null);
    return {...row, criteria:[row.points,row.difference,row.goalsFor,
      complete ? away.goalsFor : row.awayGoals ?? null,row.wins,complete ? away.wins : row.awayWins ?? null,
      ...(final ? [...opponentTotals, Number.isFinite(row.discipline) ? -row.discipline : null,row.coefficient ?? null] : [])]};
  });
  // 逐層分組，遇缺值時整個同組保留並列，避免比較器遇缺值時得到不一致的排序。
  function split(group, index, offset) {
    if (group.length === 1 || index === group[0].criteria.length ||
        group.some(row => !Number.isFinite(row.criteria[index]))) {
      return group.toSorted((a,b) => a.team.id.localeCompare(b.team.id,'en',{numeric:true}))
        .map(({criteria,...row}) => ({...row,rank:offset+1,tied:group.length > 1}));
    }
    let position = offset;
    return [...Map.groupBy(group,row => row.criteria[index])].sort(([a],[b]) => b-a).flatMap(([,tied]) => {
      const result = split(tied,index+1,position);
      position += tied.length;
      return result;
    });
  }
  return scored.length ? split(scored,0,0) : [];
}

export function leagueSituation(rows, phaseGames, verified) {
  const byId = new Map(rows.map(row => [row.team.id,row]));
  const valid = verified && rows.length === fieldSize && rows.every(row =>
    Number.isInteger(row.played) && row.played >= 0 && row.played <= phaseLength && Number.isInteger(row.points));
  return rows.map(row => {
    const {team,played:count,points,rank,tied} = row;
    const remaining = Number.isInteger(count) && count >= 0 && count <= phaseLength ? phaseLength - count : null;
    const fixtures = teamFixtures(phaseGames,team.id).filter(game => !played(game)).toSorted((a,b) => Date.parse(a.start)-Date.parse(b.start));
    const opponents = verified && fixtures.length === remaining ? fixtures.map(game => {
      const side = game.away.id === team.id ? game.home : game.away;
      const opponent = byId.get(side.id);
      return {team:side, rank:opponent?.rank ?? null, tied:opponent?.tied ?? false};
    }) : null;
    const difference = index => Number.isInteger(points) && Number.isInteger(rows[index]?.points) ? points - rows[index].points : null;
    let status = '暫列';
    if (valid) {
      const others = rows.filter(other => other !== row);
      const couldCatch = others.filter(other => other.points + 3*(phaseLength-other.played) >= points).length;
      const alreadyAbove = others.filter(other => other.points > points + 3*remaining).length;
      if (couldCatch < 8) status = '已確定前8';
      else if (couldCatch < 24) status = '已確定前24';
      else if (alreadyAbove >= 24) status = '已出局';
    }
    return {team,rank,tied,remaining,opponents,topEight:difference(7),topTwentyFour:difference(23),status};
  });
}

export function finalRound(phaseGames) {
  const explicit = phaseGames.filter(game => game.round === phaseLength);
  let group = explicit;
  const coversRound = list => list.length === fieldSize/2 && new Set(list.flatMap(teamIds)).size === fieldSize;
  if (!group.length && phaseGames.length === fieldSize*phaseLength/2) {
    // 上游未提供輪次時，只有全部八輪均能切成每隊各一場的連續時段才採用時間順序。
    const sorted = phaseGames.toSorted((a,b) => Date.parse(a.start)-Date.parse(b.start));
    for (let index = 0; index < sorted.length; index += fieldSize/2) {
      group = sorted.slice(index,index+fieldSize/2);
      if (!coversRound(group) || group.some(game => game.round && game.round !== index/(fieldSize/2)+1) ||
          index && Date.parse(sorted[index-1].start) >= Date.parse(group[0].start)) return null;
    }
  }
  if (!coversRound(group) || group.some(game => !available(game))) return null;
  const at = Date.parse(group[0].start);
  return Number.isFinite(at) && group.every(game => Date.parse(game.start) === at)
    ? {start:group[0].start, ids:group.map(game => game.id)} : null;
}

const seriesKey = game => [game.stage,...teamIds(game).toSorted()].join(':');

export function knockoutSeries(games) {
  const eligible = games.filter(game => game.stage && game.stage !== regular && [1,2].includes(game.leg) &&
    teamIds(game).every(id => id && Number(id) > 0));
  return [...Map.groupBy(eligible,seriesKey).values()].flatMap(group => {
    if (new Set(group.map(game => game.leg)).size !== group.length) return [];
    const first = group.find(game => game.leg === 1), second = group.find(game => game.leg === 2);
    const base = first ?? second;
    const ids = teamIds(base);
    const get = (game,pair) => scorePair(pair) ? ids.map(id => pair[teamIds(game).indexOf(id)]) : null;
    const leg = game => {
      if (!game) return null;
      const data = game.knockoutScore ?? {};
      const score = game.status !== 'final' || data.ambiguousScore ? null : get(game,game.score);
      return {id:game.id,status:game.status,score,regulation:get(game,data.regulation),
        extra:get(game,data.extra),penalties:get(game,data.penalties)};
    };
    const legs = [leg(first),leg(second)];
    const confirmedTotal = second?.status === 'final' ? get(second,second.knockoutScore?.aggregate) : null;
    if (confirmedTotal && !legs[1].score && legs[0]?.score) {
      const delta = confirmedTotal.map((value,i) => value-legs[0].score[i]);
      if (scorePair(delta)) {
        legs[1].score = delta;
        if (legs[1].penalties) legs[1].extra = delta;
      }
    }
    const aggregate = legs.every(row => row?.score) ? sum(legs[0].score,legs[1].score) : confirmedTotal;
    return [{stage:base.stage,teams:[base.away,base.home],legs,aggregate,secondHome:second?.home ?? null}];
  });
}

export function playoffDraw(rows, series) {
  const finished = rows.length === fieldSize && rows.every(row => row.played === phaseLength);
  const brackets = [[9,23],[11,21],[13,19],[15,17]].map(([seed,other]) => {
    const select = first => rows.slice(first-1,first+1).filter(row => row.rank >= first && row.rank <= first+1 &&
      (!row.tied || rows.filter(item => item.rank === row.rank).length + row.rank <= first+2)).map(row => row.team);
    const seeded = select(seed), unseeded = select(other);
    const matches = series.filter(tie => tie.stage === playoffs &&
      tie.teams.some(team => seeded.some(row => row.id === team.id)) &&
      tie.teams.some(team => unseeded.some(row => row.id === team.id)));
    return {seed,other,seeded,unseeded,matches:finished ? matches.map(({teams,secondHome}) => ({teams,secondHome})) : []};
  });
  return {finished,brackets};
}

const daysBetween = (a,b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

export function rotationContext(game, fixtures, domestic, localDay) {
  const entries = fixtures.filter(row => row.id !== game.id && Date.parse(row.start) !== Date.parse(game.start))
    .toSorted((a,b) => Date.parse(a.start)-Date.parse(b.start));
  const previous = entries.findLast(row => Date.parse(row.start) < Date.parse(game.start));
  const next = entries.find(row => Date.parse(row.start) > Date.parse(game.start));
  const nextDomestic = entries.find(row => Date.parse(row.start) > Date.parse(game.start) &&
    domestic.has(row.league) && domestic.get(row.league).some(item => item.team.id === row.teamId));
  const ranking = nextDomestic && domestic.get(nextDomestic.league).find(row => row.team.id === nextDomestic.opponent.id);
  const describe = row => {
    if (!row) return null;
    const date = row.timeValid === false ? row.start.slice(0,10) : localDay(row.start);
    return {date,days:daysBetween(localDay(game.start),date),scheduled:row.status === 'scheduled',...(row.status === 'live' ? {live:true} : {})};
  };
  return {previous:describe(previous) ?? null,next:describe(next) ?? null,
    nextDomestic:ranking && Number.isInteger(ranking.rank) ?
      {...describe(nextDomestic),team:nextDomestic.opponent,rank:ranking.rank} : null};
}

function utcOffset(zone, start) {
  const value = new Intl.DateTimeFormat('en',{timeZone:zone,timeZoneName:'longOffset'})
    .formatToParts(new Date(start)).find(row => row.type === 'timeZoneName').value;
  if (value === 'GMT') return 0;
  const [, sign, hours, minutes] = /GMT([+-])(\d\d):(\d\d)/.exec(value);
  return (sign === '-' ? -1 : 1)*(Number(hours)*60+Number(minutes));
}

export function travel(venue, origin, start) {
  if (!venue || !origin || !Number.isFinite(Date.parse(start))) return {};
  const [,,lat,lng,zone] = venue, [,,fromLat,fromLng,fromZone] = origin;
  const rad = degree => degree*Math.PI/180;
  const h = Math.sin(rad(lat-fromLat)/2)**2 + Math.cos(rad(lat))*Math.cos(rad(fromLat))*Math.sin(rad(lng-fromLng)/2)**2;
  return {
    ...([lat,lng,fromLat,fromLng].every(Number.isFinite) ? {distance:Math.round(12742*Math.asin(Math.sqrt(Math.min(1,h))))} : {}),
    ...(zone && fromZone ? {timeDifference:utcOffset(zone,start)-utcOffset(fromZone,start)} : {}),
  };
}

export function matchVenue(game) {
  if (!game.venue) return null;
  const {id, ...labels} = game.venue;
  return {...labels,...(game.timeValid === false ? {} :
    travel(geography.venues[id],geography.venues[geography.home[game.away.id]],game.start))};
}

export function europeContext(standings, games, complete, freshStandings = true) {
  const phaseGames = games.filter(game => game.stage === regular);
  const rows = officialOrder(standings,phaseGames);
  const verified = complete && freshStandings && rows.length === fieldSize && rows.every(row => {
    const matches = teamFixtures(phaseGames,row.team.id);
    return matches.length === phaseLength && new Set(matches.map(game =>
      teamIds(game).find(id => id !== row.team.id))).size === phaseLength &&
      matches.filter(played).length === row.played;
  });
  const mainDraw = games.filter(game => game.stage && !qualifying.test(game.stage));
  const series = knockoutSeries(mainDraw);
  const simultaneous = finalRound(phaseGames);
  const situation = leagueSituation(rows,phaseGames,verified);
  return {rows, situation, series, simultaneous, draw:playoffDraw(rows,series),
    records:new Map(rows.map(({team:{id}}) => [id,complete && mainDraw.length ? [record(mainDraw,id,1),record(mainDraw,id,0)] : null]))};
}
