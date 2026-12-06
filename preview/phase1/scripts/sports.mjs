import { execFileSync } from 'node:child_process';
import live from '../assets/live.js';
import { LEAGUES, PREVIEW_LEAGUES } from '../../../football/scripts/football-leagues.mjs';
import { TEAM_NAMES as teamNames } from '../../../football/scripts/football-team-names.mjs';
import { hongKongNames } from './football-names.mjs';
import catalog from '../data/team-names.json' with { type: 'json' };
import { footballXgLeagues } from './football-catalog.mjs';

const nba = Object.fromEntries(Object.entries(catalog.nba).map(([code, row]) => [code, row.taiwan]));
const eastTeams = new Set('ATL BOS BKN CHA CHI CLE DET IND MIA MIL NY ORL PHI TOR WSH'.split(' '));
const nbaAliases = { BK:'BKN', BRK:'BKN', GSW:'GS', NOP:'NO', NYK:'NY', PHO:'PHX', SAS:'SA', UTA:'UTAH', UTH:'UTAH', WAS:'WSH' };
export const nbaTeamKey = code => Object.hasOwn(nbaAliases,code) ? nbaAliases[code] : code;
export const isKnownNbaTeam = key => Object.hasOwn(nba,key);
const pendingLabel = /^(?:TBD|TBA|TO BE (?:DETERMINED|ANNOUNCED|DECIDED)|待定)$/i;
export function isNbaPlaceholder(team, competitorId) {
  return [team?.id,competitorId].some(id => /^(?:0|-\d+)$/.test(String(id ?? '').trim())) ||
    !!team && [team.abbreviation,team.displayName,team.name,team.shortDisplayName,team.location]
      .some(name => pendingLabel.test(String(name ?? '').trim()));
}
export const hasPendingTeam = game => !!(game.away?.pending || game.home?.pending);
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

export function espnGames(json, league) {
  if (!Array.isArray(json?.events)) throw new Error('找不到 ESPN 賽程列表');
  const nba = league.sport === 'nba';
  return json.events.filter(event => eligibleFootballStage(event,league)).map(event => {
    const competition = event.competitions?.[0];
    const sides = ['away','home'].map(side => competition?.competitors?.find(team => team.homeAway === side));
    const type = competition?.status?.type || event.status?.type;
    const pending = sides.map(side => nba && isNbaPlaceholder(side?.team,side?.id));
    if (!event.id || !finiteDate(event.date) || !type || sides.some((side,i) => !side?.team?.id && !pending[i])) {
      throw new Error('ESPN 賽事欄位不完整');
    }
    const status = /POSTPONED/i.test(type.name) ? 'postponed' : /CANCEL/i.test(type.name) ? 'cancelled'
      : type.state === 'post' ? 'final' : type.state === 'in' ? 'live' : type.state === 'pre' ? 'scheduled' : 'unknown';
    const teams = sides.map(({team},i) => {
      if (pending[i]) return { key:'TBD', name:'待定', pending:true };
      const name = team.displayName || team.name;
      return nba ? nbaTeam(team.abbreviation,name) : footballTeam(team.id,name,team.abbreviation);
    });
    const timePending = nba && (competition?.timeValid === false ||
      status === 'scheduled' && pendingLabel.test(String(type.shortDetail ?? event.status?.type?.shortDetail ?? '').trim()));
    const endedAt = competition?.endDate ?? event.endDate;
    const football = nba ? {} : live.footballResult(competition);
    const cupFinal = nba && competition?.notes?.some(note => /NBA Cup.*Championship/i.test(note.headline));
    return makeGame(event.id, event.date, status, ...teams, football.score ?? sides.map(side => number(side.score)), {
      espnId:String(event.id), ...(timePending ? {timeValid:false} : {}),
      ...(football.tie ? {tie:football.tie} : {}),
      ...(football.extended ? {extended:true, regulationScore:football.regulationScore} : {}),
      ...(nba && event.season?.type === 1 ? {exhibition:true} : {}),
      ...(nba && competition?.neutralSite ? {neutralSite:true} : {}), ...(cupFinal ? {cupFinal:true} : {}),
      ...(status === 'final' && finiteDate(endedAt) ? { endedAt } : {})
    });
  });
}

export const eligibleFootballStage = (event, league) => !league.europe ||
  !/qualif|prelim/i.test([event.season?.slug,event.competitions?.[0]?.altGameNote].join(' '));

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
  if (!rows.length || league.teams && (rows.length !== league.teams ||
      new Set(rows.map(row => row.team.id)).size !== league.teams)) throw new Error('找不到完整戰績或積分');
  return rows;
}

function officialLineup(starters, formations, includeFormations) {
  if (!starters.every(list => list.length === 11)) return null;
  if (!includeFormations) return starters;
  return { starters, formations:formations.map(value => /^\d(?:-\d)+$/.test(value ?? '') ? value : null) };
}

export function espnSummary(json, game, kind, { includeFormations = false } = {}) {
  if (kind === 'periodScores') {
    const competition = live.summaryCompetition(json, game.espnId);
    const state = live.statusOf(competition.status?.type);
    const result = live.footballResult(competition);
    if (!['live','final'].includes(game.status) || state !== game.status ||
        !['away','home'].every((side, i) => competition.competitors?.some(row =>
          row.homeAway === side && String(row.team?.id) === game[side].id &&
          (game.score?.[i] == null || result.score?.[i] === game.score[i])))) return null;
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
  return rows.map(row => {
    const [goalsFor,goalsAgainst] = String(row.scoresStr ?? '').split('-').map(value => number(value.trim()));
    return { team:footballTeam(footballXgLeagues[league?.id]?.fotmob.teams[row.id],row.name), rank:number(row.idx), played:number(row.played),
      wins:number(row.wins), draws:number(row.draws), losses:number(row.losses),
      goalsFor:goalsFor ?? null, goalsAgainst:goalsAgainst ?? null, difference:number(row.goalConDiff), points:number(row.pts) };
  });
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
