import { day, shift, espnSite, espnGames, footballTeam, scoreboard } from './sports.mjs';
import { footballSeason } from './football-pregame.mjs';
import { europeContext, rotationContext, matchVenue } from './europe.mjs';
import live from '../assets/live.js';

const byStart = (a,b) => Date.parse(a.start)-Date.parse(b.start);
const nextFixture = game => game && {start:game.start,away:game.away,home:game.home,provenance:game.provenance,
  ...(game.timeValid === false ? {timeValid:false} : {})};

export async function europeSeasonSchedule(league, date, request) {
  const year = footballSeason(date);
  const months = Array.from({length:11},(_,i) => new Date(Date.UTC(year,7+i,1)).toISOString().slice(0,7));
  const results = await Promise.all(months.map(month => request(
    league.id + '.season-schedule.' + month,'ESPN',`${espnSite}/${league.api}/scoreboard?dates=${month.replace('-','')}&limit=200`,
    JSON.parse,payload => {
      if (!Array.isArray(payload.events) || payload.events.length >= 200 ||
          payload.events.some(event => Number(event.season?.year) !== year || !event.season?.slug)) {
        throw new Error('歐戰月賽程不完整');
      }
      const confirmed = payload.events.filter(event => event.competitions?.[0]?.competitors?.length === 2 &&
        event.competitions[0].competitors.every(side => Number(side.team?.id) > 0));
      return espnGames({...payload,events:confirmed},league);
    },undefined,1)));
  return {complete:results.every(row => row.data !== null),games:[...new Map(results.flatMap(({data,provenance}) =>
    (data ?? []).map(game => [game.id,{...game,provenance}]))).values()].sort(byStart)};
}

export function allTeamFixtures(payload, id, year) {
  if (Number(payload.requestedSeason?.year ?? payload.season?.year) !== year ||
      String(payload.team?.id) !== id || !Array.isArray(payload.events)) return null;
  return payload.events.flatMap(event => {
    const competition = event.competitions?.[0];
    const sides = competition?.competitors;
    const status = live.statusOf(competition?.status?.type ?? event.status?.type);
    if (!sides?.some(row => String(row.team?.id) === id) || !Number.isFinite(Date.parse(event.date)) ||
        !['final','scheduled','live'].includes(status)) return [];
    const opponent = sides.find(row => String(row.team?.id) !== id)?.team;
    return opponent?.id && Number(opponent.id) > 0 ? [{id:String(event.id),teamId:id,start:event.date,
      status, timeValid:competition.timeValid, league:event.league?.slug,
      domestic:event.league?.isTournament === false && !/friendly/i.test(event.league.slug ?? ''), opponent:footballTeam(opponent.id,opponent.displayName ?? opponent.name)}] : [];
  });
}

export async function enrichEurope(league, inventory, domestic, date, request) {
  const confirmed = new Map(inventory.games.map(game => [game.id,game]));
  // 月賽程補齊整季，當日賽程有更新時以逐日結果優先。
  for (const game of league.games) {
    if (game.stage) confirmed.set(game.id,{...confirmed.get(game.id),...game});
  }
  const seasonGames = [...confirmed.values()].sort(byStart);
  const context = europeContext(league.standings?.value ?? [],seasonGames,inventory.complete,league.freshStandings);
  const near = seasonGames.filter(game => day(game.start) >= date && day(game.start) <= shift(date,7));
  const year = footballSeason(date);
  const teamSchedules = new Map(await Promise.all([...new Set(near.flatMap(game => [game.away.id,game.home.id]))]
    .filter(id => Number(id) > 0).map(async id => {
      const root = `${espnSite}/soccer/all/teams/${id}/schedule?season=${year}`;
      const [past,future] = await Promise.all(['','&fixture=true'].map(suffix => request(
        'europe.team-schedule.' + id,'ESPN',root + suffix,JSON.parse,payload => allTeamFixtures(payload,id,year),undefined,1)));
      const hasDomestic = rows => rows?.some(row => row.domestic);
      return [id, hasDomestic(past.data) && hasDomestic(future.data) ?
        [...new Map([...past.data,...future.data].map(row => [row.id,row])).values()] : null];
    })));
  const nearIds = new Set(near.map(game => game.id));
  const matchSeries = new Map(context.series.flatMap(tie => tie.legs.filter(Boolean).map(leg => [leg.id,tie])));
  const withContext = game => {
    const sides = [game.away,game.home];
    const fixture = confirmed.get(game.id) ?? seasonGames.find(row =>
      row.away.id === game.away.id && row.home.id === game.home.id &&
      Math.abs(Date.parse(row.start)-Date.parse(game.start)) <= 30*60000);
    return {...game,...(!game.stage && fixture?.stage ? {stage:fixture.stage} : {}),europe:{
      simultaneous:context.simultaneous?.ids.includes(fixture?.id) ?? false,
      tie:matchSeries.get(fixture?.id) ?? null,
      rotation:sides.map(team => nearIds.has(fixture?.id) && teamSchedules.get(team.id)
        ? rotationContext(game,teamSchedules.get(team.id),domestic,day) : null),
      venue:matchVenue(game.venue ? game : {...game,venue:fixture?.venue}),
    }};
  };
  const current = new Map(league.games.map(game => [game.id,game]));
  const previewGames = seasonGames.map(game => withContext(current.get(game.id) ?? {...game,
    provenance:{...game.provenance,url:scoreboard({api:'soccer/' + league.id},game.start.slice(0,10))}}));
  return {
    previewGames,
    league:{...league,games:league.games.map(withContext),
      next:league.next ?? (!league.games.some(game => day(game.start) === date) ?
        nextFixture(previewGames.find(game => day(game.start) > date && game.status === 'scheduled')) : null) ?? null,
      standings:league.standings ? {...league.standings,value:context.rows} : null,
      europe:{situation:context.situation, records:Object.fromEntries(context.records),
        simultaneous:context.simultaneous, draw:context.draw}},
  };
}

export function datePreviews({date,stamp,leagues,prior}) {
  const dates = new Set(prior.keys());
  for (const {previewGames} of leagues) {
    for (const game of previewGames) if (day(game.start) >= date) dates.add(day(game.start));
  }
  const updates = new Map();
  for (const key of [...dates].sort()) {
    if (key < date) continue;
    const existing = prior.get(key);
    const days = [key,shift(key,1)];
    if (!leagues.some(row => row.previewGames.some(game => days.includes(day(game.start))))) continue;
    const sources = {};
    const rows = leagues.map(({league,previewGames,complete}) => {
      const saved = existing?.leagues.find(row => row.id === league.id);
      const games = previewGames.filter(game => days.includes(day(game.start)));
      if (!complete || !league.freshStandings || !league.standings || saved?.games?.some(game =>
        days.includes(day(game.start)) && !games.some(next => next.id === game.id ||
          next.away.id === game.away.id && next.home.id === game.home.id) &&
        !previewGames.some(next => next.id === game.id))) return null;
      sources[league.id] = league.standings.provenance.updatedAt ?? existing?.standingsUpdatedAt?.[league.id] ?? null;
      const next = previewGames.find(game => day(game.start) > key && game.status === 'scheduled') ?? null;
      return {id:league.id,name:league.name,sport:league.sport,standings:league.standings,europe:league.europe,
        next:nextFixture(next),
        games:games.map(game => {
          const old = saved?.games.find(row => row.id === game.id);
          if (!old) return game;
          return {...old,...game,
            ...(old.odds || game.odds ? {odds:{...old.odds,...game.odds}} : {}),
            pregame:game.pregame ?? old.pregame,
            europe:{...game.europe,rotation:(game.europe?.rotation ?? [null,null]).map((row,i) => row ?? old.europe?.rotation?.[i] ?? null)}};
        })};
    });
    if (rows.some(row => !row)) continue;
    const other = existing?.leagues.filter(row => !rows.some(league => league.id === row.id)) ?? [];
    updates.set(key,{schema:1,date:key,tomorrow:days[1],timeZone:'Asia/Taipei',snapshotAt:stamp,
      lottery:existing?.lottery ?? [],leagues:[...rows,...other],standingsUpdatedAt:sources,
      ...(existing?.corners ? {corners:existing.corners} : {})});
  }
  return updates;
}
