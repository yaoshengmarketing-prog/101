import live from '../assets/live.js';
import { TEAM_NAMES } from '../../../football/scripts/football-team-names.mjs';
import { footballKey } from './sports.mjs';

export const footballSources = {
  'eng.1':['E0','england-premier-league'],
  'esp.1':['SP1','spain-la-liga'],
  'ita.1':['I1','italy-serie-a'],
  'ger.1':['D1','germany-bundesliga'],
  'fra.1':['F1','france-ligue-1'],
};

export const csvTeamIds = {
  E0: {
    Arsenal:359, 'Aston Villa':362, Bournemouth:349, Brentford:337, Brighton:331, Burnley:379,
    Chelsea:363, Coventry:388, 'Crystal Palace':384, Everton:368, Fulham:370, Hull:306, Ipswich:373,
    Leeds:357, Liverpool:364, 'Man City':382, 'Man United':360, Newcastle:361, "Nott'm Forest":393,
    Sunderland:366, Tottenham:367, 'West Ham':371, Wolves:380,
  },
  SP1: {
    Alaves:96, 'Ath Bilbao':93, 'Ath Madrid':1068, Barcelona:83, Betis:244, Celta:85, Elche:3751,
    Espanol:88, Getafe:2922, Girona:9812, 'La Coruna':90, Levante:1538, Malaga:99, Mallorca:84,
    Osasuna:97, Oviedo:92, 'Real Madrid':86, Santander:87, Sevilla:243, Sociedad:89, Valencia:94,
    Vallecano:101, Villarreal:102,
  },
  I1: {
    Atalanta:105, Bologna:107, Cagliari:2925, Como:2572, Fiorentina:109, Frosinone:4057,
    Genoa:3263, Inter:110, Juventus:111, Lazio:112, Lecce:113, Milan:103, Monza:4007, Napoli:114,
    Parma:115, Roma:104, Sassuolo:3997, Torino:239, Udinese:118, Venezia:17530,
  },
  D1: {
    Augsburg:3841, 'Bayern Munich':132, Dortmund:124, 'Ein Frankfurt':125, Elversberg:10388,
    'FC Koln':122, Freiburg:126, Hamburg:127, Hoffenheim:7911, Leverkusen:131, "M'gladbach":268,
    Mainz:2950, Paderborn:3307, 'RB Leipzig':11420, 'Schalke 04':133, Stuttgart:134,
    'Union Berlin':598, 'Werder Bremen':137, Wolfsburg:138,
  },
  F1: {
    Angers:7868, Auxerre:172, Brest:6997, 'Le Havre':3236, 'Le Mans':2697, Lens:175, Lille:166,
    Lorient:273, Lyon:167, Marseille:176, Monaco:174, Nice:2502, 'Paris FC':6851, 'Paris SG':160,
    Rennes:169, Strasbourg:180, Toulouse:179, Troyes:170,
  },
};

const numeric = value => /^[+-]?\d+(?:\.\d+)?$/.test(String(value ?? '').trim()) ? Number(value) : null;
export function matchXg(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 8 ? number : null;
}
export const goals = value => {
  const score = numeric(value?.value ?? value?.displayValue ?? value);
  return Number.isInteger(score) && score >= 0 ? score : null;
};

const londonOffset = new Intl.DateTimeFormat('en-GB', { timeZone:'Europe/London', timeZoneName:'longOffset' });
export function csvKickoff(date, time) {
  const fields = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/.exec(date);
  if (!fields) return null;
  const [, d, m, y] = fields;
  const clock = /^\d{2}:\d{2}$/.test(time) ? time : '12:00';
  const wall = Date.parse(`${y.length === 2 ? '20' + y : y}-${m}-${d}T${clock}:00Z`);
  if (!Number.isFinite(wall)) return null;
  // CSV 開球時間採英國當地時間，跨夏令時間時需先換成 UTC。
  const offset = londonOffset.formatToParts(wall).find(part => part.type === 'timeZoneName')?.value;
  const hours = Number(offset?.match(/GMT([+-]\d{2}):00/)?.[1] ?? 0);
  return new Date(wall - hours * 3600000).toISOString();
}

export const csvFields = line => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)]
  .map(([, quoted, plain]) => quoted?.replaceAll('""','"') ?? plain);
export function footballCsv(text, division, { closingOnly = false, includeCorners = false } = {}) {
  const [header, ...lines] = text.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  const columns = csvFields(header).map(value => value.trim());
  const required = ['Date','HomeTeam','AwayTeam','FTHG','FTAG'];
  if (closingOnly) required.push('AHCh');
  if (includeCorners) required.push('HC','AC');
  if (!required.every(key => columns.includes(key))) return null;
  const ids = csvTeamIds[division];
  const totalColumns = columns.filter(key => (closingOnly ? /C[<>]2\.5$/ : /[<>]2\.5$/).test(key));
  return lines.flatMap(line => {
    const values = csvFields(line);
    const get = key => values[columns.indexOf(key)]?.trim();
    const home = get('HomeTeam'), away = get('AwayTeam');
    const homeId = ids[home], awayId = ids[away];
    const start = csvKickoff(get('Date'),get('Time'));
    const homeGoals = goals(get('FTHG')), awayGoals = goals(get('FTAG'));
    if (!start || homeGoals === null || awayGoals === null) return [];
    if (!homeId || !awayId) {
      if (closingOnly) throw new Error(`${division} 隊名未對照：${home} / ${away}`);
      return [];
    }
    const half = [goals(get('HTHG')),goals(get('HTAG'))];
    const corners = includeCorners ? [goals(get('HC')),goals(get('AC'))] : null;
    const homeXg = matchXg(get('HxG')), awayXg = matchXg(get('AxG'));
    return [{ start, homeId:String(homeId), awayId:String(awayId), homeGoals, awayGoals,
      ...(corners ? {corners:corners.includes(null) ? null : corners} : {}),
      half:half.includes(null) ? null : half, spread:numeric(get('AHCh') || (closingOnly ? '' : get('AHh'))),
      ...(totalColumns.some(key => numeric(get(key)) > 1) ? {total:2.5} : {}),
      ...(homeXg !== null && awayXg !== null ? { homeXg, awayXg } : {}) }];
  });
}

function competitionScore(competition, start, id) {
  const home = competition?.competitors?.find(row => row.homeAway === 'home');
  const away = competition?.competitors?.find(row => row.homeAway === 'away');
  const homeGoals = goals(home?.score), awayGoals = goals(away?.score);
  if (!home?.team?.id || !away?.team?.id || homeGoals === null || awayGoals === null || !Number.isFinite(Date.parse(start))) return null;
  return { id:String(id ?? ''), start, homeId:String(home.team.id), awayId:String(away.team.id), homeGoals, awayGoals };
}

export function footballSchedule(payload, leagueId, season, teamId) {
  const year = payload?.requestedSeason?.year ?? payload?.season?.year;
  if (!Array.isArray(payload?.events) || (year != null && Number(year) !== season)) return null;
  return payload.events.flatMap(event => {
    const competition = event.competitions?.[0];
    const status = competition?.status?.type ?? event.status?.type;
    if ((event.league?.slug && event.league.slug !== leagueId) ||
        (event.season?.year != null && Number(event.season.year) !== season) ||
        status?.state !== 'post' || invalidFootballFinal(status)) return [];
    const row = competitionScore(competition,event.date,event.id);
    if (!row || ![row.homeId,row.awayId].includes(teamId)) return [];
    const result = live.footballResult({...competition,status:competition.status ?? event.status});
    if (result.extended) {
      if (!result.regulationScore) return [];
      [row.awayGoals,row.homeGoals] = result.regulationScore;
    }
    return [row];
  });
}

const invalidFootballFinal = status => /POSTPONED|CANCEL|ABANDON|FORFEIT|SUSPEND/i.test(status?.name ?? '');

function regulationGoals(events,row) {
  const ids = [row.homeId,row.awayId];
  const sequence = [];
  const counts = [0,0];
  for (const event of events) {
    if (!event.scoringPlay || event.shootout || /shootout|disallowed|overturn/i.test(event.type?.type ?? event.type?.text ?? '')) continue;
    const period = Number(event.period?.number ?? event.period);
    const display = String(event.clock?.displayValue ?? '').match(/^\s*(\d+)\s*['′’]?(?:\s*\+\s*(\d+)\s*['′’]?)?\s*$/);
    const seconds = numeric(event.clock?.value);
    const minute = display ? Number(display[1]) : Math.ceil(seconds / 60);
    if (period > 2 || (period !== 1 && period !== 2 && minute > 90)) continue;
    const side = live.scoringSide(event,ids);
    if (side < 0 || (!display && seconds === null)) return null;
    counts[side]++;
    sequence.push({side,half:period === 1 || (period !== 2 && minute <= 45) ? 1 : 2,
      clock:seconds ?? (minute + Number(display?.[2] ?? 0)) * 60});
  }
  if (counts[0] !== row.homeGoals || counts[1] !== row.awayGoals) return null;
  sequence.sort((a,b) => a.half - b.half || a.clock - b.clock);
  const first = sequence[0];
  const tied = first && sequence.some(goal => goal.half === first.half && goal.clock === first.clock && goal.side !== first.side);
  return {
    half:counts.map((_,i) => sequence.filter(goal => goal.half === 1 && goal.side === i).length),
    ...(!tied ? {firstGoal:first ? ids[first.side] : null} : {}),
  };
}

export function footballHistoryMatch(payload,row) {
  if (String(payload?.header?.id) !== row.id) return null;
  const competition = live.summaryCompetition(payload,row.id);
  const status = competition.status?.type;
  if (live.statusOf(status) !== 'final' || invalidFootballFinal(status)) return null;
  const match = competitionScore(competition,row.start,row.id);
  if (match?.homeId !== row.homeId || match.awayId !== row.awayId) return null;
  const {regulationScore,periods} = live.footballResult({...competition,details:payload.keyEvents ?? competition.details});
  if (regulationScore?.[0] !== row.awayGoals || regulationScore?.[1] !== row.homeGoals) return null;
  const sequence = [payload.keyEvents,competition.details,[]].filter(Array.isArray)
    .map(events => regulationGoals(events,row)).find(Boolean);
  const {firstHalf,secondHalf} = periods;
  const half = firstHalf?.every(Number.isInteger) && secondHalf?.every(Number.isInteger) &&
    firstHalf.every((n,i) => n + secondHalf[i] === regulationScore[i])
    ? firstHalf.toReversed() : null;
  return {...sequence,half:sequence?.half ?? half};
}

export function footballHistoryHalf(payload,row) {
  return footballHistoryMatch(payload,row)?.half ?? null;
}

export function footballSummary(payload, eventId) {
  if (String(payload?.header?.id) !== eventId) return null;
  const recent = Object.fromEntries((payload.lastFiveGames ?? []).flatMap(side => {
    if (!side.team?.id || !Array.isArray(side.events)) return [];
    const teamId = String(side.team.id);
    const games = side.events.flatMap(event => {
      const { gameDate:start, homeTeamId, awayTeamId } = event;
      const homeId = String(homeTeamId ?? ''), awayId = String(awayTeamId ?? '');
      const homeGoals = goals(event.homeTeamScore), awayGoals = goals(event.awayTeamScore);
      if (!homeId || !awayId || ![homeId,awayId].includes(teamId) ||
          !Number.isFinite(Date.parse(start)) || homeGoals === null || awayGoals === null) return [];
      return [{ id:String(event.id ?? ''), start, homeId, awayId, homeGoals, awayGoals }];
    });
    return [[teamId,games]];
  }));
  const meetings = (payload.seasonseries ?? []).flatMap(series => (series.events ?? []).flatMap(event => {
    const status = event.statusType;
    if ((status?.state ?? event.status) !== 'post' || /POSTPONED|CANCEL|ABANDON/i.test(status?.name ?? '')) return [];
    const row = competitionScore(event,event.date,event.id);
    return row ? [row] : [];
  }));
  return { recent, meetings };
}

const injuryAliases = {
  'man utd':360, spurs:367, forest:393, 'nottingham forest':393, 'racing club':87,
  'borussia dortmund':124, 'borussia monchengladbach':268,
  'bayern munich':132, 'stuttgart':134, 'paris saint germain':160,
};

function injuryTeam(name, division) {
  const key = footballKey(name);
  const ids = csvTeamIds[division];
  const direct = Object.entries(ids).find(([label]) => footballKey(label) === key)?.[1];
  const alternate = injuryAliases[key];
  return direct ?? (Object.values(ids).includes(alternate) ? alternate : Object.values(ids)
    .find(id => footballKey(TEAM_NAMES[id]?.sourceName) === key));
}

const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
function fplReturn(news, date) {
  const match = /\bexpected back (\d{1,2}) ([a-z]{3})(?: (\d{4}))?\b/i.exec(news);
  if (!match) return null;
  const [, d, month, year] = match;
  const index = months.indexOf(month.toLowerCase());
  if (index < 0 || Number(d) < 1 || Number(d) > 31) return null;
  const currentYear = Number(date.slice(0,4));
  const currentMonth = Number(date.slice(5,7));
  const y = year ?? currentYear + (index + 1 - currentMonth < -6 ? 1 : index + 1 - currentMonth > 6 ? -1 : 0);
  return `${y}-${String(index + 1).padStart(2,'0')}-${d.padStart(2,'0')}`;
}

export function fplInjuries(payload, date) {
  if (!Array.isArray(payload?.teams) || !Array.isArray(payload.elements)) return null;
  const teams = new Map(payload.teams.flatMap(team => {
    const id = injuryTeam(team.name,'E0');
    return id ? [[team.id,id]] : [];
  }));
  const result = {};
  for (const player of payload.elements) {
    const id = teams.get(player.team);
    if (!id || !player.web_name) continue;
    const list = result[id] ??= [];
    const news = player.news ?? '';
    const status = { i:'缺陣', n:'缺陣', s:'停賽', d:'出賽未定' }[player.status];
    if (!status || /\b(?:joined|loan|permanently|returned to)\b/i.test(news)) continue;
    const chance = player.status === 'd' ? numeric(player.chance_of_playing_next_round ??
      player.chance_of_playing_this_round ?? news.match(/(\d+)% chance/i)?.[1]) : null;
    list.push({ name:player.web_name, status, returnDate:fplReturn(news,date), chance });
  }
  return Object.keys(result).length ? result : null;
}

export const plain = html => html.replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&nbsp;/g,' ')
  .replace(/&(?:apos|#39|#x27);/gi,"'").replace(/&#(\d+);/g,(_, code) => code <= 0x10ffff ? String.fromCodePoint(Number(code)) : '').trim();

export function sportsgamblerInjuries(html, division) {
  const result = {};
  const blocks = html.split(/<div\b[^>]*class="injury-block"[^>]*>/i).slice(1);
  for (const block of blocks) {
    const title = block.match(/<h3\b[^>]*class="injuries-title"[^>]*>([\s\S]*?)<\/h3>/i)?.[1];
    const id = title && injuryTeam(plain(title),division);
    if (!id) continue;
    const list = result[id] ??= [];
    for (const [,row] of block.matchAll(/<div\b[^>]*class="inj-container"[^>]*>([\s\S]*?)<\/div>/gi)) {
      const field = name => plain(row.match(new RegExp(`<span\\b[^>]*class="${name}[^"]*"[^>]*>([\\s\\S]*?)<\\/span>`, 'i'))?.[1] ?? '');
      const name = field('inj-player'), info = field('inj-info');
      const type = row.match(/class="inj-type ([^"]+)"/i)?.[1] ?? '';
      const status = /card|suspend|ban/i.test(type + ' ' + info) ? '停賽'
        : /questionmark|doubt/i.test(type + ' ' + info) ? '出賽未定' : type ? '缺陣' : null;
      const date = field('inj-return');
      if (name && status) list.push({ name, status, returnDate:/^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null, chance:null });
    }
  }
  return Object.keys(result).length ? result : null;
}
