import { LEAGUES } from '../../../football/scripts/football-leagues.mjs';
import { TEAM_NAMES as existingNames } from '../../../football/scripts/football-team-names.mjs';

import { additionalTeamNames, hongKongNames } from './football-names.mjs';

const teamNames = { ...existingNames, ...additionalTeamNames };
const nba = {
  ATL:'老鷹', BOS:'塞爾提克', BKN:'籃網', CHA:'黃蜂', CHI:'公牛', CLE:'騎士', DAL:'獨行俠',
  DEN:'金塊', DET:'活塞', GS:'勇士', HOU:'火箭', IND:'溜馬', LAC:'快艇', LAL:'湖人', MEM:'灰熊',
  MIA:'熱火', MIL:'公鹿', MIN:'灰狼', NO:'鵜鶘', NY:'尼克', OKC:'雷霆', ORL:'魔術', PHI:'76人',
  PHX:'太陽', POR:'拓荒者', SAC:'國王', SA:'馬刺', TOR:'暴龍', UTAH:'爵士', WSH:'巫師',
};
const eastTeams = new Set('ATL BOS BKN CHA CHI CLE DET IND MIA MIL NY ORL PHI TOR WSH'.split(' '));
const nbaAliases = { BRK:'BKN', GSW:'GS', NOP:'NO', NYK:'NY', PHO:'PHX', SAS:'SA', UTA:'UTAH', WAS:'WSH' };
export function nbaConference(code) {
  const key = nbaAliases[code] || code;
  return Object.hasOwn(nba,key) ? eastTeams.has(key) ? 'east' : 'west' : null;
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
  ...Object.entries(LEAGUES).map(([id, row]) => ({ id, name:row.label, sport:'football', api:'soccer/' + id,
    backup:'https://www.fotmob.com/leagues/' + fotmob[id] })),
];

export const day = value => new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 10);
export const shift = (date, amount) => new Date(Date.parse(date) + amount * 86400000).toISOString().slice(0, 10);
const compactDay = date => date.replaceAll('-', '');
const finiteDate = value => value && Number.isFinite(Date.parse(value));
const number = value => /^[+-]?\d+(?:\.\d+)?%?$/.test(String(value ?? '')) ? parseFloat(value) : null;
const plain = html => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#(?:39|x27);|&apos;/gi, "'").trim();

export function footballKey(name) {
  const key = (name || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return footballAliases[key] || key;
}

function nbaTeam(code, name) {
  const key = nbaAliases[code] || code;
  return { key, abbreviation:key, name:nba[key] || name, sourceName:name, ...(nba[key] ? {} : {unmapped:true}) };
}

function footballTeam(id, name, abbreviation) {
  const known = teamNames[id] ? String(id) : Object.keys(teamNames).find(key => footballKey(teamNames[key].sourceName) === footballKey(name));
  const display = teamNames[known]?.zhTW || name;
  const alias = hongKongNames[known];
  return { id:id ? String(id) : known ?? null, key:footballKey(teamNames[known]?.sourceName || name),
    abbreviation:abbreviation || null, ...(known ? {} : {unmapped:true}), name:alias && alias.replace(/\s/g, '') !== display.replace(/\s/g, '') ? `${display}（${alias}）` : display };
}

function makeGame(id, start, status, away, home, scores, extra = {}) {
  return { id:String(id), start, status, away, home, score:scores.every(n => n !== null) && ['live','final'].includes(status) ? scores : null, ...extra };
}

export function espnGames(json, league) {
  if (!Array.isArray(json?.events)) throw new Error('找不到 ESPN 賽程列表');
  return json.events.map(event => {
    const competition = event.competitions?.[0];
    const sides = ['away','home'].map(side => competition?.competitors?.find(team => team.homeAway === side));
    const type = competition?.status?.type || event.status?.type;
    if (!event.id || !finiteDate(event.date) || !type || sides.some(side => !side?.team?.id)) throw new Error('ESPN 賽事欄位不完整');
    const status = /POSTPONED/i.test(type.name) ? 'postponed' : /CANCEL/i.test(type.name) ? 'cancelled'
      : type.state === 'post' ? 'final' : type.state === 'in' ? 'live' : type.state === 'pre' ? 'scheduled' : 'unknown';
    const teams = sides.map(({team}) => league.sport === 'nba' ? nbaTeam(team.abbreviation, team.displayName || team.name)
      : footballTeam(team.id, team.displayName || team.name, team.abbreviation));
    return makeGame(event.id, event.date, status, ...teams, sides.map(side => number(side.score)), { espnId:String(event.id) });
  });
}

export function espnStandings(json, league) {
  const collect = (node, conference) => {
    const group = /eastern|\beast\b/i.test(node.name) ? 'east' : /western|\bwest\b/i.test(node.name) ? 'west' : conference;
    return [
      ...(node.standings?.entries ?? []).map((entry, i) => ({ ...entry, conference:group, position:i+1 })),
      ...(node.children ?? []).flatMap(child => collect(child,group))
    ];
  };
  const rows = collect(json).map(({ team, stats, conference, position }) => {
    const values = Object.fromEntries(stats.map(stat => [stat.name, stat.value]));
    const wins = number(values.wins), losses = number(values.losses);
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
  }).filter(row => league.sport === 'nba' ? row.wins !== null && row.losses !== null : row.points !== null);
  if (!rows.length) throw new Error('找不到有效戰績或積分');
  return rows;
}

export function espnSummary(json, game, kind) {
  const header = json?.header?.competitions?.[0];
  if (String(json?.header?.id) !== game.espnId) throw new Error('ESPN 單場 ID 不符');
  const sides = [game.away, game.home];
  if (kind === 'lineup') {
    const starters = sides.map(team => (json.rosters?.find(row => String(row.team?.id) === team.id)?.roster ?? [])
      .filter(player => player.starter === true).map(player => player.athlete?.displayName).filter(Boolean));
    return starters.every(list => list.length === 11) ? starters : null;
  }
  if (header?.status?.type?.state !== 'post' || !game.score || !sides.every((team, index) =>
    header.competitors?.some(row => String(row.team?.id) === team.id && number(row.score) === game.score[index]))) return null;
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

export function fotmobGames(page) {
  if (!Array.isArray(page.fixtures?.allMatches)) throw new Error('找不到 FotMob 賽程');
  return page.fixtures.allMatches.filter(row => finiteDate(row.status?.utcTime) && row.home?.id && row.away?.id)
    .map(row => {
      const state = row.status;
      const status = /postponed/i.test(state.reason?.long ?? '') ? 'postponed' : state.cancelled ? 'cancelled'
        : state.finished ? 'final' : state.started ? 'live' : 'scheduled';
      const teams = [row.away, row.home].map(team => footballTeam(null, team.name));
      const [home, away] = (state.scoreStr ?? '').split(' - ').map(number);
      return makeGame('fotmob-' + row.id, state.utcTime, status, ...teams, [away ?? null, home ?? null], { fotmobPath:row.pageUrl });
    });
}

export function fotmobStandings(page) {
  const rows = page.table?.[0]?.data?.table?.all;
  if (!rows?.length) throw new Error('找不到 FotMob 積分榜');
  return rows.map(row => {
    const [goalsFor,goalsAgainst] = String(row.scoresStr ?? '').split('-').map(value => number(value.trim()));
    return { team:footballTeam(null,row.name), rank:number(row.idx), played:number(row.played),
      wins:number(row.wins), draws:number(row.draws), losses:number(row.losses),
      goalsFor:goalsFor ?? null, goalsAgainst:goalsAgainst ?? null, difference:number(row.goalConDiff), points:number(row.pts) };
  });
}

export function fotmobSummary(page, game, kind) {
  const { general, content, header } = page;
  if (!general?.matchId || String(general.matchId) !== game.fotmobPath?.split('#')[1]) throw new Error('FotMob 單場 ID 不符');
  if (kind === 'lineup') {
    const lineup = content?.lineup;
    if (lineup?.lineupType !== 'standard') return null;
    const starters = [lineup.awayTeam, lineup.homeTeam].map(team => (team?.starters ?? []).map(row => row.name).filter(Boolean));
    return starters.every(list => list.length === 11) ? starters : null;
  }
  if (!header?.status?.finished || !game.score || header.status.scoreStr !== `${game.score[1]} - ${game.score[0]}`) return null;
  const groups = content?.stats?.Periods?.All?.stats ?? [];
  const get = key => groups.flatMap(group => group.stats ?? []).find(row => row.key === key)?.stats ?? [];
  const shots = get('total_shots'), onTarget = get('ShotsOnTarget'), possession = get('BallPossesion');
  const stats = [1,0].map(i => ({ shots:number(shots[i]), onTarget:number(onTarget[i]), possession:number(possession[i]) }));
  return stats.some(row => Object.values(row).some(value => value !== null)) ? stats : null;
}

function easternStart(date, time) {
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
  'Day-To-Day':'每日觀察', 'Game Time Decision':'賽前決定' };
const injury = (name, status) => ({ name, status:injuryLabels[status] || status || null });
export function espnInjuries(json) {
  if (!Array.isArray(json?.injuries)) throw new Error('找不到 ESPN 傷兵列表');
  return Object.fromEntries(json.injuries.map(row => [row.displayName, (row.injuries ?? [])
    .filter(entry => entry.athlete?.displayName).map(entry => injury(entry.athlete.displayName, entry.status))]));
}
export function cbsInjuries(html) {
  const rows = {};
  for (const [, block] of html.matchAll(/(<h4 class="TableBase-title[^"]*"[\s\S]*?<\/h4>[\s\S]*?<table\b[\s\S]*?<\/table>)/g)) {
    const code = block.match(/\/nba\/teams\/([A-Z]+)\//)?.[1];
    const entries = [...block.matchAll(/<tr class="TableBase-bodyTr[^"]*"[^>]*>([\s\S]*?)<\/tr>/g)].flatMap(([, row]) => {
      const name = row.match(/CellPlayerName--long"><span[^>]*><a[^>]*>([^<]+)/)?.[1];
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)];
      return name ? [injury(plain(name), cells[4] ? plain(cells[4][1]) : null)] : [];
    });
    if (code && entries.length) rows[nbaTeam(code).key] = entries;
  }
  if (!Object.keys(rows).length) throw new Error('找不到 CBS 傷兵列表');
  return rows;
}

export const espnSite = 'https://site.api.espn.com/apis/site/v2/sports';
export const espnStats = 'https://site.api.espn.com/apis/v2/sports';
export const scoreboard = (league, date) => `${espnSite}/${league.api}/scoreboard?dates=${compactDay(date)}`;
export const reference = date => {
  const season = Number(date.slice(0,4)) + Number(Number(date.slice(5,7)) >= 8);
  const month = new Intl.DateTimeFormat('en', {month:'long',timeZone:'UTC'}).format(new Date(date)).toLowerCase();
  return `https://www.basketball-reference.com/leagues/NBA_${season}_games-${month}.html`;
};
