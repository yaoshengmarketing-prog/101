import { execFileSync } from 'node:child_process';
import live from '../assets/live.js';
import { LEAGUES, PREVIEW_LEAGUES } from '../../../football/scripts/football-leagues.mjs';
import { TEAM_NAMES as teamNames } from '../../../football/scripts/football-team-names.mjs';
import { hongKongNames } from './football-names.mjs';
import catalog from '../data/team-names.json' with { type: 'json' };
import { footballXgLeagues } from './football-catalog.mjs';
import { europeanMatch } from './europe.mjs';

const nba = Object.fromEntries(Object.entries(catalog.nba).map(([code, row]) => [code, row.taiwan]));
const eastTeams = new Set('ATL BOS BKN CHA CHI CLE DET IND MIA MIL NY ORL PHI TOR WSH'.split(' '));
const nbaAliases = { BK:'BKN', BRK:'BKN', CHO:'CHA', GSW:'GS', NOP:'NO', NYK:'NY', PHO:'PHX', SAS:'SA', UTA:'UTAH', UTH:'UTAH', WAS:'WSH' };
export const nbaTeamKey = code => Object.hasOwn(nbaAliases,code) ? nbaAliases[code] : code;
export const isKnownNbaTeam = key => Object.hasOwn(nba,key);
const pendingLabel = /^(?:TBD|TBA|TO BE (?:DETERMINED|ANNOUNCED|DECIDED)|待定)$/i;
export function isNbaPlaceholder(team, competitorId) {
  return [team?.id,competitorId].some(id => /^(?:0|-\d+)$/.test(String(id ?? '').trim())) ||
    !!team && [team.abbreviation,team.displayName,team.name,team.shortDisplayName,team.location]
      .some(name => pendingLabel.test(String(name ?? '').trim()));
}
export const hasPendingTeam = game => !!(game.away?.pending || game.home?.pending);
export const isNbaCupFinal = competition => competition?.notes?.some(note =>
  /(?:NBA Cup|In-Season Tournament).*Championship/i.test(note.headline));
export function nbaConference(code) {
  const key = nbaTeamKey(code);
  return isKnownNbaTeam(key) ? eastTeams.has(key) ? 'east' : 'west' : null;
}
const footballAliases = {
  'deportivo la coruna':'deportivo', 'deportivo la coruña':'deportivo', 'deportivo coruna':'deportivo',
  'deportivo alaves':'alaves', 'deportivo a coruna':'deportivo', roma:'as roma',
  auxerre:'aj auxerre', 'le havre':'le havre ac', monaco:'as monaco', rennes:'stade rennais',
  'paderborn':'sc paderborn 07', 'sc paderborn':'sc paderborn 07',
  'hamburger sv':'hamburg sv', 'freiburg':'sc freiburg', 'augsburg':'fc augsburg',
  'le mans fc':'le mans', 'elversberg':'sv elversberg',
  'coventry city':'coventry city', 'wolverhampton wanderers':'wolverhampton wanderers',
  'brighton and hove albion':'brighton hove albion', 'brighton hove albion':'brighton hove albion',
  'manchester utd':'manchester united', 'psg':'paris saint germain', 'internazionale':'inter milan',
  'inter':'inter milan', 'milan':'ac milan', 'atletico madrid':'atletico madrid',
  'bayern munchen':'bayern munich', 'bayern munchen munich':'bayern munich',
  'bayer 04 leverkusen':'bayer leverkusen', '1 fc koln':'fc cologne', 'koln':'fc cologne',
  '1 fc heidenheim':'heidenheim', 'tsg hoffenheim':'hoffenheim', '1 fc union berlin':'union berlin',
  '1 fsv mainz 05':'mainz', 'mainz 05':'mainz', 'borussia mgladbach':'borussia monchengladbach',
  'celta vigo':'celta vigo', 'celta':'celta vigo', 'real oviedo':'real oviedo', 'athletic club':'athletic bilbao',
  'girona fc':'girona', 'rayo vallecano':'rayo vallecano', 'paris fc':'paris fc',
};
const fotmob = {
  'eng.1':'47/overview/premier-league', 'esp.1':'87/overview/laliga', 'ita.1':'55/overview/serie-a',
  'ger.1':'54/overview/bundesliga', 'fra.1':'53/overview/ligue-1',
};
export const leagues = [
  { id:'nba', name:'NBA', sport:'nba', api:'basketball/nba' },
  ...Object.entries({...LEAGUES,...PREVIEW_LEAGUES}).map(([id, row]) => ({
    ...row, id, name:row.label, sport:'football', api:'soccer/' + id,
    backup:'https://www.fotmob.com/leagues/' + (row.fotmob ?? fotmob[id])
  })),
  { id:'nfl', name:'美式足球', sport:'nfl', api:'football/nfl' },
];

export const day = value => new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 10);
export const shift = (date, amount) => new Date(Date.parse(date) + amount * 86400000).toISOString().slice(0, 10);
export const pregameLocked = (game, previous, pastKickoff) =>
  Boolean(previous?.locked || game.status !== 'scheduled' || pastKickoff);
const compactDay = date => date.replaceAll('-', '');
const finiteDate = value => value && Number.isFinite(Date.parse(value));
const number = value => /^[+-]?\d+(?:\.\d+)?%?$/.test(String(value ?? '')) ? parseFloat(value) : null;
const plain = html => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#(?:39|x27);|&apos;/gi, "'").trim();

export function footballKey(name) {
  const key = (name || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return footballAliases[key] || key;
}

function nbaTeam(code, name) {
  const key = nbaTeamKey(code);
  const known = isKnownNbaTeam(key);
  return { key, abbreviation:key, name:known ? nba[key] : name, sourceName:name, ...(known ? {} : {unmapped:true}) };
}

export function footballTeam(id, name, abbreviation) {
  const known = teamNames[id] ? String(id) : Object.keys(teamNames).find(key => footballKey(teamNames[key].sourceName) === footballKey(name));
  const display = teamNames[known]?.zhTW || name;
  const alias = hongKongNames[known];
  return { id:id ? String(id) : known ?? null, key:footballKey(teamNames[known]?.sourceName || name),
    abbreviation:abbreviation || null, ...(known ? {} : {unmapped:true}), name:alias && alias.replace(/\s/g, '') !== display.replace(/\s/g, '') ? `${display}（${alias}）` : display };
}

function makeGame(id, start, status, away, home, scores, extra = {}) {
  return { id:String(id), start, status, away, home, score:scores.every(n => n !== null) && ['live','final'].includes(status) ? scores : null, ...extra };
}

const nflTeams = Object.entries(catalog.nfl);
export const nflTeamKey = (code, id) => nflTeams.find(([key, row]) =>
  (id != null ? row.espnId === String(id) : key === code || row.scores365 === code))?.[0];
export function nflTeam(code, id, name) {
  const key = nflTeamKey(code, id);
  const row = catalog.nfl[key];
  return row ? { key, id:row.espnId, abbreviation:key, name:row.taiwan, short:row.short }
    : { key:code, id:String(id ?? ''), abbreviation:code, name, unmapped:true };
}

function nflRecord(value) {
  const parts = /^(\d+)-(\d+)(?:-(\d+))?$/.exec(value ?? '');
  return parts ? parts[1] + '-' + parts[2] + (Number(parts[3]) > 0 ? '-' + parts[3] : '') : null;
}
const weatherLabels = {
  sunny:'晴朗', 'mostly sunny':'大致晴朗', 'partly sunny':'晴時多雲', 'intermittent clouds':'晴時多雲',
  'partly cloudy':'局部多雲', 'mostly cloudy':'多雲', cloudy:'陰天', rain:'雨', showers:'陣雨',
  'light rain':'小雨', 'heavy rain':'大雨', thunderstorms:'雷雨', snow:'雪', fog:'霧', clear:'晴朗',
};
function nflWeather(venue, weather) {
  if (venue?.indoor === true) return { indoor:true };
  const temperature = number(weather?.temperature);
  const condition = weatherLabels[weather?.displayValue?.toLowerCase()];
  return temperature !== null || condition ? { celsius:temperature === null ? null : Math.round((temperature-32)*5/9), condition } : null;
}

export function nflScoreboardDates(from, through) {
  const start = easternDay(from + 'T00:00:00+08:00');
  const end = easternDay(through + 'T23:59:59+08:00');
  const dates = [];
  for (let date = start; date <= end; date = shift(date,1)) dates.push(date);
  return dates;
}

export function espnGames(json, league) {
  if (!Array.isArray(json?.events)) throw new Error('找不到 ESPN 賽程列表');
  const nba = league.sport === 'nba';
  const nfl = league.sport === 'nfl';
  return json.events.filter(event => nfl ? Number(event.season?.type) === 2 : eligibleFootballStage(event,league)).map(event => {
    const competition = event.competitions?.[0];
    const sides = ['away','home'].map(side => competition?.competitors?.find(team => team.homeAway === side));
    const type = competition?.status?.type || event.status?.type;
    const pending = sides.map(side => nba && isNbaPlaceholder(side?.team,side?.id));
    if (!event.id || !finiteDate(event.date) || !type || sides.some((side,i) => !side?.team?.id && !pending[i])) {
      throw new Error('ESPN 賽事欄位不完整');
    }
    let status = nfl ? live.nflStatus(type) : live.statusOf(type);
    if (league.sport === 'football' && status === 'final' &&
        (type.completed === false || /ABANDON|FORFEIT|SUSPEND|DELAY/i.test(type.name ?? ''))) status = 'unknown';
    const teams = sides.map(({team},i) => {
      if (pending[i]) return { key:'TBD', name:'待定', pending:true };
      const name = team.displayName || team.name;
      if (nfl) return nflTeam(team.abbreviation,team.id,team.displayName);
      return nba ? nbaTeam(team.abbreviation,name) : footballTeam(team.id,name,team.abbreviation);
    });
    const timePending = nba && (competition?.timeValid === false ||
      status === 'scheduled' && pendingLabel.test(String(type.shortDetail ?? event.status?.type?.shortDetail ?? '').trim()));
    const endedAt = competition?.endDate ?? event.endDate;
    const football = league.sport === 'football' ? live.footballResult(competition) : {};
    const cupFinal = nba && isNbaCupFinal(competition);
    return makeGame(event.id, event.date, status, ...teams, football.score ?? sides.map(side => number(side.score)), {
      espnId:String(event.id), ...(timePending ? {timeValid:false} : {}),
      ...(football.tie ? {tie:football.tie} : {}),
      ...(league.europe ? europeanMatch(event,competition,football) : {}),
      ...(league.id === 'aus.1' && /final|play.?off|knockout/i.test([
        event.season?.slug, competition.altGameNote, ...(competition.notes ?? []).map(note => note.headline)
      ].join(' ')) ? {stage:'finals'} : {}),
      ...(football.extended ? {extended:true, regulationScore:football.regulationScore} : {}),
      ...(nba && event.season?.type === 1 ? {exhibition:true} : {}),
      ...(nba && competition?.neutralSite ? {neutralSite:true} : {}), ...(cupFinal ? {cupFinal:true} : {}),
      ...(nfl ? {
        sport:'nfl', season:Number(event.season.year), week:number(event.week?.number),
        competitionId:String(competition.id ?? event.id), nflPeriod:number(competition.status?.period ?? event.status?.period),
        nflPeriods:live.nflLineScores(competition), liveDetail:status === 'live' ? live.detail('nfl',competition.status ?? event.status) : '',
        nflSituation:status === 'live' ? live.nflSituation(competition.situation,competition.competitors) : null,
        records:sides.map(side => nflRecord(side.records?.find(row => row.type === 'total')?.summary)),
        weather:nflWeather(competition.venue,event.weather ?? competition.weather), neutralSite:competition.neutralSite === true,
      } : {}),
      ...(status === 'final' && finiteDate(endedAt) ? { endedAt } : {})
    });
  });
}

export const eligibleFootballStage = (event, league) => !league.europe ||
  !/qualif|prelim/i.test([event.season?.slug,event.competitions?.[0]?.altGameNote].join(' '));

function leaguePhaseStandings(rows, league) {
  const count = league.teams;
  if (rows.length !== count || new Set(rows.map(row => row.team.id)).size !== count ||
      rows.some(row => row.team.unmapped || !Number.isInteger(row.rank) || row.rank < 1 || row.rank > count) ||
      !rows.every(row => Number.isInteger(row.played) && Number.isInteger(row.points))) {
    throw new Error('找不到完整聯賽階段積分榜');
  }
  return rows;
}

export function espnStandings(json, league) {
  const collect = (node, conference) => {
    const group = /eastern|\beast\b/i.test(node.name) ? 'east' : /western|\bwest\b/i.test(node.name) ? 'west' : conference;
    return [
      ...(node.standings?.entries ?? []).map((entry, i) => ({ ...entry, conference:group, position:i+1 })),
      ...(node.children ?? []).flatMap(child => collect(child,group))
    ];
  };
  const nodes = league.europe ? (json.children ?? []).filter(node => /^league phase$/i.test(node.name)) : [json];
  const entries = nodes.flatMap(node => collect(node)).filter(({team}) => league.sport !== 'nba' || !isNbaPlaceholder(team));
  const rows = entries.map(({ team, stats, conference, position }) => {
    const values = Object.fromEntries(stats.map(stat => [stat.name, stat.value]));
    const wins = number(values.wins), losses = number(values.losses);
    if (league.sport === 'nfl') {
      const record = (...types) => nflRecord(stats.find(stat => types.includes(stat.type))?.displayValue);
      return { team:nflTeam(team.abbreviation,team.id,team.displayName), wins, losses, ties:number(values.ties) ?? 0,
        overall:record('total'), home:record('home'), away:record('road'), division:record('vsdiv','divisionrecord'),
        conference:record('vsconf'), streak:stats.find(stat => stat.name === 'streak')?.displayValue,
        pointsFor:number(values.pointsFor), pointsAgainst:number(values.pointsAgainst) };
    }
    if (league.sport === 'nba') {
      const record = (...keys) => {
        const value = stats.find(stat => keys.includes(stat.type) || keys.includes(stat.name))?.displayValue;
        return /^\d+-\d+$/.test(value) ? value : null;
      };
      return { team:nbaTeam(team.abbreviation,team.displayName || team.name), wins, losses,
        conference:conference ?? nbaConference(team.abbreviation), rank:number(values.playoffSeed || values.rank) ?? (conference ? position : null),
        home:record('home','Home'), away:record('road','away','Road'), lastTen:record('lasttengames','Last Ten Games') };
    }
    return { team:footballTeam(team.id,team.displayName,team.abbreviation), wins, losses,
      rank:number(values.rank) ?? position, played:number(values.gamesPlayed), draws:number(values.ties),
      goalsFor:number(values.pointsFor), goalsAgainst:number(values.pointsAgainst),
      difference:number(values.pointDifferential), points:number(values.points) };
  });
  if (league.europe) return leaguePhaseStandings(rows,league);
  const complete = rows.filter(row => league.sport === 'football' ? row.points !== null : row.wins !== null && row.losses !== null);
  if (!complete.length || league.teams && (complete.length !== league.teams ||
      new Set(complete.map(row => row.team.id)).size !== league.teams)) throw new Error('找不到完整戰績或積分');
  return complete;
}

function officialLineup(starters, formations, includeFormations) {
  if (!starters.every(list => list.length === 11)) return null;
  if (!includeFormations) return starters;
  return { starters, formations:formations.map(value => /^\d(?:-\d)+$/.test(value ?? '') ? value : null) };
}

export function espnSummary(json, game, kind, { includeFormations = false } = {}) {
  if (kind === 'periodScores' || kind === 'knockoutScore') {
    const competition = live.summaryCompetition(json, game.espnId);
    const state = live.statusOf(competition.status?.type);
    const result = live.footballResult(competition);
    if (!['live','final'].includes(game.status) || state !== game.status ||
        !['away','home'].every((side, i) => competition.competitors?.some(row =>
          row.homeAway === side && String(row.team?.id) === game[side].id &&
          (game.score?.[i] == null || result.score?.[i] === game.score[i] ||
            kind === 'knockoutScore' && game.knockoutScore?.ambiguousScore)))) return null;
    if (kind === 'knockoutScore') {
      const {knockoutScore} = europeanMatch({season:{slug:game.stage}},
        {...competition,leg:competition.leg ?? game.leg},result);
      return knockoutScore ? {knockoutScore,score:result.score} : null;
    }
    const scores = Object.fromEntries(Object.entries(result.periods)
      .map(([period,pair]) => [period,pair?.every(value => value != null) ? pair : null]));
    return Object.values(scores).some(Boolean) ? scores : null;
  }
  const header = json?.header?.competitions?.[0];
  if (String(json?.header?.id) !== game.espnId) throw new Error('ESPN 單場 ID 不符');
  const sides = [game.away, game.home];
  if (kind === 'lineup') {
    const rosters = sides.map(team => json.rosters?.find(row => String(row.team?.id) === team.id));
    const starters = rosters.map(row => (row?.roster ?? [])
      .filter(player => player.starter === true).map(player => player.athlete?.displayName).filter(Boolean));
    return officialLineup(starters,rosters.map(row => row?.formation),includeFormations);
  }
  if (header?.status?.type?.state !== 'post' || !game.score) return null;
  const result = live.footballResult(header);
  if (!sides.every((team,index) => result.score?.[index] === game.score[index] &&
      header.competitors?.some(row => String(row.team?.id) === team.id))) return null;
  const stats = sides.map(team => {
    const values = json.boxscore?.teams?.find(row => String(row.team?.id) === team.id)?.statistics ?? [];
    const get = name => number(values.find(stat => stat.name === name)?.displayValue);
    return { shots:get('totalShots'), onTarget:get('shotsOnTarget'), possession:get('possessionPct') };
  });
  return stats.some(row => Object.values(row).some(value => value !== null)) ? stats : null;
}

export function fotmobPage(html) {
  const content = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!content) throw new Error('找不到 FotMob 頁面資料');
  return JSON.parse(content).props.pageProps;
}

export function fotmobGames(page, league) {
  if (!Array.isArray(page.fixtures?.allMatches)) throw new Error('找不到 FotMob 賽程');
  return page.fixtures.allMatches.filter(row => finiteDate(row.status?.utcTime) && row.home?.id && row.away?.id)
    .map(row => {
      const state = row.status;
      const status = /postponed/i.test(state.reason?.long ?? '') ? 'postponed' : state.cancelled ? 'cancelled'
        : state.finished ? 'final' : state.started ? 'live' : 'scheduled';
      const teams = [row.away, row.home].map(team => footballTeam(footballXgLeagues[league?.id]?.fotmob.teams[team.id], team.name));
      const [home, away] = (state.scoreStr ?? '').split(' - ').map(number);
      return makeGame('fotmob-' + row.id, state.utcTime, status, ...teams, [away ?? null, home ?? null], { fotmobPath:row.pageUrl });
    });
}

export function fotmobStandings(page, league) {
  const rows = page.table?.[0]?.data?.table?.all;
  if (!rows?.length || league?.teams && rows.length !== league.teams) throw new Error('找不到完整積分榜');
  const standings = rows.map(row => {
    const [goalsFor,goalsAgainst] = String(row.scoresStr ?? '').split('-').map(value => number(value.trim()));
    return { team:footballTeam(footballXgLeagues[league?.id]?.fotmob.teams[row.id],row.name), rank:number(row.idx), played:number(row.played),
      wins:number(row.wins), draws:number(row.draws), losses:number(row.losses),
      goalsFor:goalsFor ?? null, goalsAgainst:goalsAgainst ?? null, difference:number(row.goalConDiff), points:number(row.pts) };
  });
  return league?.europe ? leaguePhaseStandings(standings,league) : standings;
}

export function fotmobSummary(page, game, kind, { includeFormations = false } = {}) {
  const { general, content, header } = page;
  if (!general?.matchId || String(general.matchId) !== game.fotmobPath?.split('#')[1]) throw new Error('FotMob 單場 ID 不符');
  if (kind === 'lineup') {
    const lineup = content?.lineup;
    if (lineup?.lineupType !== 'standard') return null;
    const teams = [lineup.awayTeam,lineup.homeTeam];
    const starters = teams.map(team => (team?.starters ?? []).map(row => row.name).filter(Boolean));
    return officialLineup(starters,teams.map(team => team?.formation),includeFormations);
  }
  if (!header?.status?.finished || !game.score || header.status.scoreStr !== `${game.score[1]} - ${game.score[0]}`) return null;
  const groups = content?.stats?.Periods?.All?.stats ?? [];
  const get = key => groups.flatMap(group => group.stats ?? []).find(row => row.key === key)?.stats ?? [];
  const shots = get('total_shots'), onTarget = get('ShotsOnTarget'), possession = get('BallPossesion');
  const stats = [1,0].map(i => ({ shots:number(shots[i]), onTarget:number(onTarget[i]), possession:number(possession[i]) }));
  return stats.some(row => Object.values(row).some(value => value !== null)) ? stats : null;
}

export function easternStart(date, time) {
  const parts = time.match(/^(\d{1,2}):(\d{2})([ap])$/);
  if (!parts) return null;
  const hour = Number(parts[1]) % 12 + (parts[3] === 'p' ? 12 : 0);
  const wall = Date.parse(`${date}T${String(hour).padStart(2,'0')}:${parts[2]}:00Z`);
  const zone = new Intl.DateTimeFormat('en', { timeZone:'America/New_York', timeZoneName:'longOffset' })
    .formatToParts(wall).find(part => part.type === 'timeZoneName')?.value;
  return new Date(wall - Number(zone.match(/GMT([+-]\d{2}):00/)[1]) * 3600000).toISOString();
}

export function referenceGames(html, target) {
  if (!html.includes('data-stat="game_start_time"')) throw new Error('找不到 Basketball Reference 賽程');
  return [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].flatMap(([, row]) => {
    const get = name => row.match(new RegExp(`data-stat="${name}"[^>]*>([\\s\\S]*?)<\\/(?:td|th)>`))?.[1] ?? '';
    const date = row.match(/data-stat="date_game" csk="(\d{8})\w+"/)?.[1];
    if (date !== compactDay(target)) return [];
    const start = easternStart(target, plain(get('game_start_time')));
    const sides = ['visitor_team_name','home_team_name'].map(key => {
      const cell = get(key);
      const code = cell.match(/\/teams\/([A-Z]+)\//)?.[1];
      return code ? nbaTeam(code, plain(cell)) : null;
    });
    if (!start || sides.some(team => !team)) throw new Error('Basketball Reference 賽事欄位不完整');
    const scores = [number(plain(get('visitor_pts'))), number(plain(get('home_pts')))];
    const note = plain(get('game_remarks'));
    const status = /postponed/i.test(note) ? 'postponed' : /cancel/i.test(note) ? 'cancelled'
      : scores.every(score => score !== null) ? 'final' : 'scheduled';
    return [makeGame('reference-' + date + '-' + sides.map(team => team.key).join('-'), start, status, ...sides, scores)];
  });
}

export function cbsStandings(html) {
  const rows = [...html.matchAll(/<tr class="TableBase-bodyTr[^"]*"[^>]*>([\s\S]*?)<\/tr>/g)].flatMap(([, row]) => {
    const team = row.match(/class="TeamName"><a href="\/nba\/teams\/([A-Z]+)\/[^"]+"[^>]*>([^<]+)/);
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)];
    if (!team || cells.length < 4) return [];
    const [wins, losses] = cells.slice(2,4).map(cell => number(plain(cell[1])));
    return wins === null || losses === null ? [] : [{ team:nbaTeam(team[1],team[2]), wins, losses }];
  });
  if (!rows.length) throw new Error('找不到 CBS 戰績');
  const ranked = ['east','west'].flatMap(conference => rows.filter(row => nbaConference(row.team.key) === conference)
    .sort((a,b) => b.wins/(b.wins+b.losses || 1) - a.wins/(a.wins+a.losses || 1))
    .map((row,i) => ({...row,conference,rank:i+1})));
  return [...ranked,...rows.filter(row => row.team.unmapped)];
}

const injuryLabels = { Out:'缺陣', Doubtful:'出賽機率低', Questionable:'出賽待定', Probable:'可能出賽',
  Available:'可出賽', 'Day-To-Day':'每日觀察', 'Game Time Decision':'賽前決定' };
const injury = (name, status) => ({ name, status:injuryLabels[status] || '待確認' });
// ESPN 的狀態欄有時寫 Out，但自己的說明文字寫 questionable／probable／doubtful（例如 Cade Cunningham）。
// 只有退回 ESPN 時才會用到；這種不一致標成「待確認」，不直接當缺陣。
const conflictingComment = /\b(?:questionable|probable|doubtful)\b/i;
export const byInjuryName = (a, b) => a.name.localeCompare(b.name,'en') || String(a.status).localeCompare(String(b.status));
export function espnInjuries(json, { includeReported = false } = {}) {
  if (!Array.isArray(json?.injuries)) throw new Error('找不到 ESPN 傷兵列表');
  return Object.fromEntries(json.injuries.filter(row => Array.isArray(row.injuries)).map(row => [row.displayName, row.injuries
    .filter(entry => entry.athlete?.displayName).map(entry => {
      const comment = entry.shortComment || entry.longComment || '';
      const conflict = entry.status === 'Out' && comment.match(conflictingComment)?.[0];
      const row = injury(entry.athlete.displayName, entry.status);
      return { ...row, ...(conflict ? {status:'待確認'} : {}), ...(includeReported ? {
        reported:row.status, ...(conflict ? {commentStatus:injuryLabels[conflict[0].toUpperCase() + conflict.slice(1).toLowerCase()]} : {}),
      } : {}) };
    }).sort(byInjuryName)]));
}

// NBA 官方傷兵報告（PDF，每 15 分鐘一份，美東時間命名）。先轉成文字，再依賽事分組。
const reportTeams = Object.entries(catalog.nba).map(([key, row]) => [row.english, key]);
const easternClock = new Intl.DateTimeFormat('en-US', { timeZone:'America/New_York', hourCycle:'h23',
  year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' });
const easternParts = ms => Object.fromEntries(easternClock.formatToParts(ms).map(part => [part.type, part.value]));
export const easternDay = value => { const p = easternParts(new Date(value).getTime()); return `${p.year}-${p.month}-${p.day}`; };
export const officialReportBase = 'https://ak-static.cms.nba.com/referee/injury/';
export function officialReportUrls(now, count = 8) {
  const slot = Math.floor(new Date(now).getTime() / 900000) * 900000;
  return Array.from({length:count}, (_, i) => {
    const p = easternParts(slot - i * 900000), hour = Number(p.hour);
    return `${officialReportBase}Injury-Report_${p.year}-${p.month}-${p.day}_${String(hour % 12 || 12).padStart(2,'0')}_${p.minute}${hour >= 12 ? 'PM' : 'AM'}.pdf`;
  });
}
export function pdfToText(buffer) {
  return execFileSync('pdftotext', ['-layout','-','-'], { input:buffer, maxBuffer:32*1024*1024, timeout:20000 }).toString('utf8');
}
const playerLine = /(\p{L}[\p{L}.'’\- ]*,\s+\p{L}[\p{L}.'’\- ]*?)\s{2,}(Out|Available|Questionable|Doubtful|Probable)\b(.*)$/u;
export function officialInjuries(text) {
  const stamp = text.match(/Injury Report:\s*(\d\d)\/(\d\d)\/(\d\d)\s+(\d{1,2}:\d\d)\s+([AP])M/);
  if (!stamp) throw new Error('找不到 NBA 官方傷兵報告');
  const groups = [];
  let date = null, group = null, team = null;
  for (const line of text.split('\n')) {
    const dated = line.match(/^\s*(\d\d)\/(\d\d)\/(\d{4})\s/);
    if (dated) date = `${dated[3]}-${dated[1]}-${dated[2]}`;
    const matchup = line.match(/\b([A-Z]{2,3}@[A-Z]{2,3})\b/);
    if (matchup && date) { group = { date, matchup:matchup[1], teams:new Map() }; groups.push(group); team = null; }
    if (!group) continue;
    for (const [english, key] of reportTeams) {
      if (line.includes(english)) { team = key; if (!group.teams.has(key)) group.teams.set(key, { pending:false, entries:[], available:[] }); }
    }
    if (!team) continue;
    if (line.includes('NOT YET SUBMITTED')) { group.teams.get(team).pending = true; continue; }
    const player = line.match(playerLine);
    if (!player) continue;
    const [lastName, firstName] = player[1].split(/\s{2,}/).at(-1).split(/,\s+/);
    // G League 下放／雙向合約不是傷病，不列入。
    if (/G League/.test(player[3])) continue;
    const name = `${firstName.trim()} ${lastName.trim()}`;
    if (player[2] === 'Available') group.teams.get(team).available.push(name);
    else group.teams.get(team).entries.push(injury(name,player[2]));
  }
  if (!groups.length) throw new Error('官方傷兵報告沒有賽事');
  return { groups, publishedAt:easternStart(`20${stamp[3]}-${stamp[1]}-${stamp[2]}`,stamp[4] + stamp[5].toLowerCase()) };
}
// 官方報告對某場某隊的名單；沒有涵蓋（還沒提交或報告沒列這場）回傳 null，由呼叫端退回 ESPN。
export function officialTeamReport(report, team, game) {
  const keys = [game.away.key,game.home.key];
  const date = easternDay(game.start);
  const group = report.groups.find(row => row.date === date && row.matchup.split('@').map(nbaTeamKey).join('|') === keys.join('|'));
  if (!group) return null;
  const own = group.teams.get(team.key);
  if (own) return own.pending ? null : own;
  const other = group.teams.get(keys.find(key => key !== team.key));
  return other && !other.pending ? {entries:[],available:[]} : null;
}

export function officialSide(report, team, game) {
  return officialTeamReport(report,team,game)?.entries ?? null;
}
const nflInjuryLabels = { Out:'缺陣', Doubtful:'出賽機率低', Questionable:'出賽未定', 'Injured Reserve':'長期傷兵名單', IR:'長期傷兵名單' };
const bodyParts = {
  ankle:'腳踝', back:'背部', calf:'小腿', chest:'胸部', concussion:'腦震盪', elbow:'手肘', finger:'手指',
  foot:'足部', groin:'鼠蹊部', hamstring:'大腿後側', hand:'手部', hip:'髖部', knee:'膝蓋',
  neck:'頸部', shoulder:'肩部', thigh:'大腿', toe:'腳趾', wrist:'手腕', abdomen:'腹部', achilles:'阿基里斯腱',
};
function nflInjury(name, status, position, bodyPart) {
  const label = nflInjuryLabels[status] ?? (/injured reserve|\bIR\b/i.test(status ?? '') ? nflInjuryLabels.IR :
    /\bdoubtful\b/i.test(status ?? '') ? nflInjuryLabels.Doubtful :
    /\bquestionable\b/i.test(status ?? '') ? nflInjuryLabels.Questionable : /^out\b/i.test(status ?? '') ? nflInjuryLabels.Out : null);
  return label && name ? { name, status:label, position, bodyPart:bodyParts[bodyPart?.toLowerCase()] } : null;
}
const byNflInjury = (a,b) => Number(b.position === 'QB') - Number(a.position === 'QB') || byInjuryName(a,b);

export function cbsInjuries(html, sport = 'nba') {
  const rows = {};
  for (const [, block] of html.matchAll(/(<h4 class="TableBase-title[^"]*"[\s\S]*?<\/h4>[\s\S]*?<table\b[\s\S]*?<\/table>)/g)) {
    const code = (sport === 'nfl' ? block.match(/\/nfl\/teams\/([A-Z]+)\//i) : block.match(/\/nba\/teams\/([A-Z]+)\//))?.[1]?.toUpperCase();
    const entries = [...block.matchAll(/<tr class="TableBase-bodyTr[^"]*"[^>]*>([\s\S]*?)<\/tr>/g)].flatMap(([, row]) => {
      const name = row.match(/CellPlayerName--long"><span[^>]*><a[^>]*>([^<]+)/)?.[1] ??
        (sport === 'nfl' ? row.match(/<a[^>]+href="[^"]*\/nfl\/players\/[^"]+"[^>]*>([^<]+)/)?.[1] : null);
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)];
      if (!name) return [];
      if (sport === 'nba') return [injury(plain(name), cells[4] ? plain(cells[4][1]) : null)];
      const values = cells.map(([,value]) => plain(value));
      const status = values.find(value => Object.hasOwn(nflInjuryLabels,value) || /injured reserve|\b(?:questionable|doubtful|IR)\b|^out\b/i.test(value));
      const item = nflInjury(plain(name),status,values[1],values.find(value => bodyParts[value.toLowerCase()]));
      return item ? [item] : [];
    });
    if (sport === 'nba' && code && entries.length) rows[nbaTeam(code).key] = entries;
    if (sport === 'nfl' && nflTeamKey(code)) rows[nflTeamKey(code)] = entries.sort(byNflInjury);
  }
  if (!Object.keys(rows).length) throw new Error('找不到 CBS 傷兵列表');
  return rows;
}

const nflStats = new Set(['totalYards','netPassingYards','rushingYards','thirdDownEff','fourthDownEff','redZoneAttempts',
  'possessionTime','turnovers','interceptions','totalPenaltiesYards']);

const nflScoring = {
  'field-goal':'射門得分', touchdown:'達陣', 'extra-point':'加分', 'two-point-conversion':'兩分轉換', safety:'安全分',
};
export function nflSummary(payload, game) {
  const competition = live.summaryCompetition(payload,game.espnId);
  const teams = [game.away,game.home];
  const competitors = teams.map(team => competition.competitors?.find(row => String(row.team?.id) === team.id));
  if (competitors.some(team => !team)) throw new Error('NFL 單場隊伍不符');
  const injuries = teams.map(team => {
    const group = payload.injuries?.find(row => String(row.team?.id) === team.id);
    return Array.isArray(group?.injuries) ? group.injuries.map(row => nflInjury(row.athlete?.displayName,row.status,
      row.athlete?.position?.abbreviation,row.details?.type ?? row.details?.location)).filter(Boolean).sort(byNflInjury) : null;
  });
  const recent = teams.map(team => {
    const group = payload.lastFiveGames?.find(row => String(row.team?.id) === team.id);
    return group?.events?.flatMap(row => {
      const score = [number(row.awayTeamScore),number(row.homeTeamScore)];
      const home = String(row.homeTeamId) === team.id;
      if (!row.opponent || !finiteDate(row.gameDate) || Date.parse(row.gameDate) >= Date.parse(game.start) || score.some(value => value === null)) return [];
      return [{ id:String(row.id), date:day(row.gameDate), home, score:home ? score.toReversed() : score,
        opponent:nflTeam(row.opponent.abbreviation,row.opponent.id,row.opponent.displayName), overtime:/OT/i.test(row.score ?? '') ? true : undefined }];
    }).sort((a,b) => b.date.localeCompare(a.date)).slice(0,5) ?? null;
  });
  const sameFinal = game.status === 'final' && live.nflStatus(competition.status?.type) === 'final' &&
    competitors.every((row,i) => number(row.score) === game.score?.[i]);
  const stats = sameFinal ? teams.map(team => {
    const entries = payload.boxscore?.teams?.find(row => String(row.team?.id) === team.id)?.statistics;
    return Object.fromEntries((entries ?? []).filter(stat => nflStats.has(stat.name)).map(stat => [stat.name,stat.displayValue]));
  }) : null;
  const scoring = sameFinal ? (payload.scoringPlays ?? []).flatMap(row => {
    const side = teams.findIndex(team => team.id === String(row.team?.id));
    const period = number(row.period?.number);
    const score = [number(row.awayScore),number(row.homeScore)];
    const label = nflScoring[row.scoringType?.name] ?? (row.scoringType?.name === 'pat' ? '加分' : '得分');
    return side >= 0 && period > 0 && score.every(value => value !== null) ?
      [{ side, period, clock:row.clock?.displayValue, label, score }] : [];
  }) : null;
  return { injuries, recent, stats:stats?.every(row => Object.keys(row).length) ? stats : null, scoring,
    weather:nflWeather(payload.gameInfo?.venue,payload.gameInfo?.weather) };
}

export function nflTeamSchedule(payload, team) {
  if (!Array.isArray(payload?.events) || String(payload.team?.id) !== team.id) throw new Error('NFL 球隊賽程不符');
  return payload.events.filter(row => Number(row.season?.type ?? row.seasonType?.type) === 2 &&
    finiteDate(row.date) && live.nflStatus(row.competitions?.[0]?.status?.type) === 'final')
    .map(row => ({ id:String(row.id), start:row.date, overtime:Number(row.competitions?.[0]?.status?.period) > 4 }))
    .sort((a,b) => b.start.localeCompare(a.start));
}

export function nflRest(start, schedule) {
  const prior = schedule?.find(row => Date.parse(row.start) < Date.parse(start));
  if (!prior) return null;
  const days = (Date.parse(easternDay(start)) - Date.parse(easternDay(prior.start))) / 86400000;
  return { days:Math.max(0,days - 1), shortWeek:days < 7 };
}

const scores365 = 'https://webws.365scores.com/web';
export const nflStandings365Url = scores365 + '/standings/?competitions=352&langId=1';
export const nflScores365Url = date => scores365 + '/games/allscores/?sports=6&competitions=352&langId=1&timezoneName=Asia%2FTaipei&startDate=' + date + '&endDate=' + date;
export const nflGame365Url = id => scores365 + '/game/?langId=1&gameId=' + id;
export function nflStandings365(payload) {
  const table = payload?.standings?.find(row => row.competitionId === 352 && row.stageNum === 2);
  if (!table?.rows?.length) throw new Error('找不到 NFL 戰績');
  return [...new Map(table.rows.flatMap(row => {
    if (!nflTeamKey(row.competitor?.symbolicName)) return [];
    const team = nflTeam(row.competitor.symbolicName);
    const wins = number(row.gamesWon), losses = number(row.gamesLost), ties = number(row.gamesEven) ?? 0;
    if (wins === null || losses === null) return [];
    return [[team.key, { team, wins, losses, ties, pointsFor:number(row.for), pointsAgainst:number(row.against) }]];
  })).values()];
}

export function nflFinal365(payload, game) {
  if (!Array.isArray(payload?.games)) throw new Error('找不到 NFL 比分列表');
  const matches = payload.games.filter(row => row.sportId === 6 && row.competitionId === 352 && row.stageNum === 2 &&
    row.statusGroup === 4 && /^Final/i.test(row.statusText ?? row.shortStatusText ?? '') &&
    Math.abs(Date.parse(row.startTime) - Date.parse(game.start)) <= 15*60000 &&
    [game.away,game.home].every((team,i) => nflTeamKey(row[i ? 'homeCompetitor' : 'awayCompetitor']?.symbolicName) === team.key));
  if (matches.length !== 1 || !/^\d+$/.test(matches[0].id)) return null;
  const row = matches[0];
  return { id:String(row.id), score:[number(row.awayCompetitor.score),number(row.homeCompetitor.score)] };
}

export function keepsNflScoreVerification(game, previous) {
  if (previous?.scoreCheck !== 'verified') return false;
  const scores = row => [row.score,row.nflPeriods?.quarters,row.nflPeriods?.overtime ?? null];
  return JSON.stringify(scores(game)) === JSON.stringify(scores(previous));
}

export function nflScoreCheck(game, final, detail365) {
  if (!game.score || !final?.score.every(value => value !== null)) return 'pending';
  const agrees = score => score.every((value,i) => value === game.score[i]);
  if (!agrees(final.score)) return 'conflict';
  const periods = [...(game.nflPeriods?.quarters ?? []), ...(game.nflPeriods?.overtime || game.nflPeriod > 4 ? [game.nflPeriods?.overtime] : [])];
  const sum = rows => [0,1].map(i => rows.reduce((total,row) => total + row[i],0));
  const complete = rows => rows.length >= 4 && rows.every(row => row?.every(value => value !== null));
  if (!complete(periods)) return 'pending';
  if (!agrees(sum(periods))) return 'conflict';
  const second = detail365?.game;
  if (String(second?.id) !== final.id || second.statusGroup !== 4) return 'pending';
  const stages = (second.stages ?? []).filter(row => row.isEnded).map(row => ({
    label:String(row.shortName ?? row.name ?? '').toUpperCase(),
    score:[number(row.awayCompetitorScore),number(row.homeCompetitorScore)],
  }));
  const breakdown = ['Q1','Q2','Q3','Q4'].map(label => {
    const rows = stages.filter(row => row.label === label);
    return rows.length === 1 ? rows[0].score : null;
  });
  const overtime = stages.filter(row => /^(?:[1-9]\d*\s*)?OT(?:\s*\d+)?$|^OVERTIME$/.test(row.label)).map(row => row.score);
  if (periods.length > 4 && !overtime.length || overtime.some(row => row.includes(null))) return 'pending';
  if (overtime.length) breakdown.push(sum(overtime));
  if (!complete(breakdown)) return 'pending';
  const totals = [number(second.awayCompetitor?.score),number(second.homeCompetitor?.score)];
  if (totals.some(value => value === null)) return 'pending';
  return agrees(totals) && agrees(sum(breakdown)) && JSON.stringify(periods) === JSON.stringify(breakdown) ? 'verified' : 'conflict';
}

export const espnSite = 'https://site.api.espn.com/apis/site/v2/sports';
export const espnStats = 'https://site.api.espn.com/apis/v2/sports';
export const scoreboard = (league, date) => `${espnSite}/${league.api}/scoreboard?dates=${compactDay(date)}`;
export const reference = date => {
  const season = Number(date.slice(0,4)) + Number(Number(date.slice(5,7)) >= 8);
  const month = new Intl.DateTimeFormat('en', {month:'long',timeZone:'UTC'}).format(new Date(date)).toLowerCase();
  return `https://www.basketball-reference.com/leagues/NBA_${season}_games-${month}.html`;
};
