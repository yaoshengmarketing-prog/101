import names from '../data/team-names.json' with {type:'json'};
import players from '../data/player-names.json' with {type:'json'};
import { americanPrice, espnMarket } from './odds.mjs';
import { day, easternDay } from './sports.mjs';

const sides = ['away','home'];
const nameKey = value => String(value ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const aliases = Map.groupBy(Object.entries(names.nhl).flatMap(([key,team]) =>
  [key,team.espn,team.english,team.taiwan,...team.aliases ?? []].filter(Boolean).map(name => [nameKey(name),key])),
  ([name]) => name);
export const teamKey = value => {
  const keys = new Set(aliases.get(nameKey(value))?.map(([,key]) => key));
  return keys.size === 1 ? keys.values().next().value : undefined;
};
export const teamName = key => ({key,name:names.nhl[key]?.taiwan});
const pair = (away,home) => [away,home];
const same = (a,b) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
const amount = value => value != null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const goals = value => Number.isInteger(amount(value)) && Number(value) >= 0 ? Number(value) : null;
const scorePair = (away,home) => pair(goals(away),goals(home)).every(value => value !== null) ? pair(Number(away),Number(home)) : null;
const timeOf = value => Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const gameKey = row => row.start && row.teams.every(Boolean) && [row.start,...row.teams].join('/');
const gameStatus = status => ({STATUS_FINAL:'final',STATUS_SCHEDULED:'scheduled',STATUS_IN_PROGRESS:'live',
  STATUS_END_PERIOD:'live',STATUS_POSTPONED:'postponed',STATUS_CANCELED:'cancelled',STATUS_SUSPENDED:'abandoned'})[status] ?? 'unknown';
const finishType = detail => /shootout|\/SO/i.test(detail) ? 'shootout' : /overtime|\/OT/i.test(detail) ? 'overtime' : 'regulation';

export function espnHockey(payload) {
  return (payload?.events ?? []).flatMap(event => {
    const competition = event.competitions?.[0];
    const teams = sides.map(side => competition?.competitors?.find(team => team.homeAway === side));
    const type = competition?.status?.type ?? event.status?.type;
    const status = gameStatus(type?.name);
    // ESPN NHL 的 year 指球季結束年（例如 2027 為 2026–27 球季）。
    const endYear = /^\d{4}$/.test(String(event.season?.year ?? '')) ? Number(event.season.year) : null;
    const season = endYear === null || endYear < 1901 ? null : endYear - 1;
    const row = {
      id:String(event.id), start:timeOf(competition?.date ?? event.date),
      teams:teams.map(side => teamKey(side?.team?.abbreviation)),
      teamIds:teams.map(side => String(side?.team?.id ?? '')),
      stage:event.season?.type, status,
      ...(season === null ? {} : {season}),
      score:['final','live'].includes(status) ? scorePair(...teams.map(team => team?.score)) : null,
      finish:status === 'final' ? finishType(type.shortDetail ?? '') : null,
      periods:Array.from({length:3},(_,i) => scorePair(...teams.map(team => team?.linescores?.find(item => item.period === i+1)?.value))),
      overtime:scorePair(...teams.map(team => team?.linescores?.find(item => item.period === 4)?.value)),
      probables:teams.map(team => team?.probables?.find(row => row.name === 'probableStartingGoalie') ?? null),
      odds:espnMarket(competition?.odds)
    };
    return gameKey(row) ? [row] : [];
  });
}

export function leagueHockey(payload) {
  return (payload?.gameWeek ?? []).flatMap(date => (date.games ?? []).flatMap(game => {
    const status = ({OFF:'final',FINAL:'final',LIVE:'live',CRIT:'live',FUT:'scheduled',PRE:'scheduled'})[game.gameState];
    const row = {id:game.id, start:timeOf(game.startTimeUTC), teams:sides.map(side => teamKey(game[side+'Team']?.abbrev)),
      zone:game.venueTimezone, stage:game.gameType, season:game.season,
      nicknames:sides.map(side => game[side+'Team']?.commonName?.default),
      status:game.gameScheduleState === 'PPD' ? 'postponed' : status ?? 'unknown',
      score:['live','final'].includes(status) ? scorePair(game.awayTeam.score,game.homeTeam.score) : null,
      finish:({REG:'regulation',OT:'overtime',SO:'shootout'})[game.gameOutcome?.lastPeriodType]};
    return gameKey(row) ? [row] : [];
  }));
}

export function scoreBackup(payload) {
  return (payload?.games ?? []).flatMap(game => {
    if (game.competitionId !== 366 || game.isHomeAwayInverted === true) return [];
    const type = game.shortStatusText ?? '';
    const status = game.statusGroup === 4 && /^Final/i.test(type) ? 'final' :
      game.statusGroup === 3 ? 'live' : /^Postponed/i.test(type) ? 'postponed' :
      /^Cancel/i.test(type) ? 'cancelled' : game.statusGroup === 2 ? 'scheduled' : 'unknown';
    const row = {id:game.id,start:timeOf(game.startTime), teams:sides.map(side => teamKey(game[side+'Competitor']?.symbolicName)),
      status,finish:status === 'final' ? finishType(type) : null,
      score:['live','final'].includes(status) ? scorePair(...sides.map(side => game[side+'Competitor']?.score)) : null};
    return gameKey(row) ? [row] : [];
  });
}

export function compareScores(primary, backup) {
  const a = primary?.score, b = backup?.score;
  if (a && b && !same(a,b)) return {score:null,check:'conflict'};
  return {score:a ?? b ?? null,check:a && b ? 'verified' : a || b ? 'single' : 'missing'};
}

export function scoreDetails(game, league, rail, total) {
  if (!total || game?.status !== 'final') return null;
  const raw = rail?.linescore?.byPeriod ?? [];
  const official = raw.filter(row => row.periodDescriptor?.periodType === 'REG');
  if (!same(total,league?.score)) return null;
  const periods = [1,2,3].map(i => {
    const p = official.find(row => row.periodDescriptor.number === i);
    const value = scorePair(p?.away,p?.home);
    return same(value,game.periods?.[i-1]) ? value : null;
  });
  if (!periods.every(Boolean) || league?.finish !== game.finish) return null;
  const regulation = periods.reduce(([a,b],[c,d]) => [a+c,b+d],[0,0]);
  const overtime = raw.find(row => row.periodDescriptor?.periodType === 'OT');
  const extra = scorePair(overtime?.away,overtime?.home);
  const finish = game.finish;
  return {periods,regulation,finish,...(finish !== 'regulation' && same(extra,game.overtime) ? {overtime:extra} : {}),
    ...(finish === 'shootout' && total[0] !== total[1] ? {decidingSide:total[0] > total[1] ? 0 : 1} : {})};
}

// 正規盤只採三節；含決勝盤採官方終場，射門決勝的逐次進球不計入。
export function scopeScore(game, scope) {
  if (game?.status !== 'final') return null;
  if (scope === 'regulation') return game.hockey?.score?.regulation ?? null;
  if (scope === 'includingExtra') return game.score ?? null;
  if ([1,2,3].includes(scope)) return game.hockey?.score?.periods?.[scope-1] ?? null;
  return null;
}

export function settleHockey(game, {scope,kind,line,options,tieRule}) {
  const score = scopeScore(game,scope);
  if (!score || !Array.isArray(options)) return null;
  const [away,home] = score;
  if (kind === 'moneyline') return home > away ? 'home' : home < away ? 'away' : options.includes('draw') ? 'draw' : null;
  // 四分之一球須拆成兩盤，預覽不對這類線位結算。
  if (!Number.isFinite(line) || !Number.isInteger(line*2)) return null;
  const difference = kind === 'spread' ? home + line - away : kind === 'total' ? away + home - line : null;
  if (difference === null) return null;
  if (!difference) {
    if (kind === 'spread' && options.includes('draw')) return 'draw';
    if (kind === 'total' && options.includes('exact')) return 'exact';
    return options.length === 2 && tieRule === 'refund' ? 'push' : null;
  }
  return kind === 'spread' ? difference > 0 ? 'home' : 'away' : difference > 0 ? 'over' : 'under';
}

function venueDay(game) {
  try {
    if (!game.zone || !game.start) return null;
    return new Intl.DateTimeFormat('en-CA',{timeZone:game.zone,dateStyle:'short'}).format(new Date(game.start));
  } catch { return null; }
}

export function hockeyRest(current, previous) {
  const from = venueDay(previous ?? {}), through = venueDay(current ?? {});
  const hours = (Date.parse(current?.start)-Date.parse(previous?.start))/3600000;
  if (!from || !through || !(hours > 0)) return null;
  const days = (Date.parse(through)-Date.parse(from))/86400000;
  if (!Number.isInteger(days) || days < 1) return null;
  return {days:days-1,backToBack:days === 1,hours:Math.round(hours*10)/10};
}

// ESPN 的球員 team.id 和候選隊伍不一定相符。名字必須在當場的獨立隊伍名單再核對。
export function verifiedGoalie(candidate, team, independent) {
  const athlete = candidate?.athlete;
  if (!team?.id || !athlete?.id || String(athlete.team?.id ?? '') !== String(team.id) ||
      independent?.team !== team.key || !nameKey(athlete.displayName) ||
      nameKey(independent.name) !== nameKey(athlete.displayName)) return null;
  const state = candidate.status?.type;
  return ['expected','confirmed'].includes(state) ? {name:athlete.displayName,
    confirmed:state === 'confirmed' && independent.confirmed === true} : null;
}

export function projectedGoalies(game, entries, missing) {
  if (game.status !== 'scheduled') return [];
  const match = entries?.find(row => timeOf(row.start) === game.start && same(row.teams,game.teams));
  if (!match) return [];
  return game.teams.map((team,i) => {
    const candidate = verifiedGoalie(game.probables[i],{id:game.teamIds[i],key:team},
      match.goalies?.find(goalie => goalie.team === team));
    if (!candidate) return null;
    const name = players.nhl?.[team]?.[candidate.name];
    if (!name) { missing.add(team + ' / ' + candidate.name); return null; }
    return {...candidate,name};
  });
}

export function nhlLineupArticle(html) {
  for (const [,json] of html.matchAll(/<script\b[^>]*\btype=["']application\/ld(?:\+|&#x2b;|&#43;)json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const article = JSON.parse(json);
      if (article['@type'] === 'NewsArticle' && typeof article.articleBody === 'string' &&
          timeOf(article.datePublished) && timeOf(article.dateModified)) return article;
    } catch { /* 其他結構化資料可能無法解析。 */ }
  }
  return null;
}

export function nhlProjectedLineup(article, game, stamp) {
  if (!article || !game?.nicknames?.every(Boolean) || Date.parse(article.dateModified) > Date.parse(stamp) ||
      Date.parse(article.datePublished) > Date.parse(stamp) || easternDay(article.datePublished) !== easternDay(game.start)) return null;
  const sections = article.articleBody.split(/##\s+\*\*([^*\n]+)\*\*/g);
  const matches = [];
  for (let i = 1; i < sections.length; i += 2) {
    const heading = /^(.+?) \([\d-]+\) (?:at|vs\.?) (.+?) \([\d-]+\)$/i.exec(sections[i].trim());
    if (heading && same(heading.slice(1).map(nameKey),game.nicknames.map(nameKey))) matches.push(sections[i+1]);
  }
  if (matches.length !== 1) return null;
  const lines = matches[0].split('\n').map(line => line.trim()).filter(Boolean);
  const goalies = game.nicknames.flatMap((name,i) => {
    const title = nameKey(name + ' projected lineup');
    const start = lines.findIndex(line => nameKey(line) === title);
    if (start === -1) return [];
    const end = lines.findIndex((line,j) => j > start && /^\*+Scratched:/i.test(line));
    if (end - start < 3) return [];
    const pair = lines.slice(end-2,end);
    // 名單末尾的兩個單人欄位依序為先發、替補。隊名與先發人選還要核對 ESPN。
    return pair.every(line => /^[\p{L}\p{M} .’'-]+$/u.test(line)) ?
      [{team:game.teams[i],name:pair[0],confirmed:false}] : [];
  });
  return goalies.length ? {start:game.start,teams:game.teams,goalies} : null;
}

export function projectedGoalieStats(game, official, summary, landing) {
  const comparison = landing?.matchup?.goalieComparison;
  if (landing?.id !== official.id || comparison?.contextSeason !== official.season ||
      comparison?.contextLabel !== 'regular_season' || summary?.header?.id !== game.id) return [];
  return sides.map((side,i) => {
    const label = side+'Team', athlete = game.probables[i]?.athlete;
    const team = summary.goalies?.[label];
    if (!athlete?.id || team?.teamId !== game.teamIds[i] || teamKey(landing[label]?.abbrev) !== game.teams[i]) return null;
    const espn = team.athletes?.find(row => row.id === athlete.id && nameKey(row.displayName) === nameKey(athlete.displayName));
    const nhl = comparison[label]?.leaders?.find(row => row.positionCode === 'G' &&
      nameKey(row.firstName?.default + ' ' + row.lastName?.default) === nameKey(athlete.displayName));
    if (!espn || !nhl) return null;
    const read = name => amount(espn.statistics?.find(row => row.name === name)?.displayValue);
    const {gamesPlayed:count,savePctg:savePct,gaa} = nhl;
    if (!Number.isInteger(count) || count < 0 || count !== read('games') ||
        !Number.isFinite(savePct) || savePct < 0 || savePct > 1 || !Number.isFinite(gaa) || gaa < 0 ||
        savePct !== read('savePct') || gaa !== read('avgGoalsAgainst')) return null;
    return {count,savePct,gaa};
  });
}

const goalieName = name => nameKey(name?.replace(/^(.).*?\s+/u,'$1 '));
export function boxGoalies(game, summary, box, missing) {
  return game.teams.map((team,i) => {
    const label = sides[i]+'Team';
    const primaryTeam = summary?.boxscore?.players?.find(row =>
      teamKey(row.team?.abbreviation) === team && String(row.team?.id) === game.teamIds[i]);
    if (!primaryTeam || teamKey(box?.[label]?.abbrev) !== team) return null;
    const primary = primaryTeam.statistics?.find(group => group.name === 'goalies');
    const starter = box?.playerByGameStats?.[label]?.goalies?.find(row => row.starter === true);
    const matches = primary?.athletes?.filter(row =>
      starter?.name?.default && goalieName(row.athlete?.displayName) === nameKey(starter.name.default)) ?? [];
    if (matches.length !== 1) return null;
    const [row] = matches;
    const name = row.athlete.displayName;
    if (row.athlete.team?.id && String(row.athlete.team.id) !== game.teamIds[i]) return null;
    const stat = key => goals(row.stats?.[primary.keys?.indexOf(key)]);
    const saves = stat('saves'), shots = stat('shotsAgainst');
    if (!(shots > 0) || saves === null || saves > shots || saves !== starter.saves || shots !== starter.shotsAgainst) return null;
    const localized = players.nhl?.[team]?.[name];
    if (!localized) { missing.add(team + ' / ' + name); return null; }
    return {name:localized,confirmed:true,saves,shots};
  });
}

const record = values => values?.length === 3 && values.every(value => Number.isInteger(value) && value >= 0) ? values : null;
const recordText = value => record(String(value ?? '').split('-').map(part => part.trim() === '' ? NaN : Number(part)));
const statTriple = (row,prefix = '') => {
  const keys = prefix ? ['Wins','Losses','OtLosses'].map(key => prefix+key) : ['wins','losses','otLosses'];
  return record(keys.map(key => row?.[key]));
};

export function teamRecords(espn, nhl) {
  const secondary = new Map((nhl?.standings ?? []).map(row => [teamKey(row.teamAbbrev?.default),row]));
  const result = new Map();
  for (const group of espn?.children ?? []) for (const entry of group.standings?.entries ?? []) {
    const key = teamKey(entry.team?.abbreviation), alt = secondary.get(key);
    const stats = Object.fromEntries((entry.stats ?? []).map(row => [row.name,row.summary ?? row.value]));
    const current = {};
    for (const [name,column,prefix] of [['overall','overall',''],['home','Home','home'],['away','Road','road'],['lastTen','Last Ten Games','l10']]) {
      const value = recordText(stats[column]);
      if (same(value,statTriple(alt,prefix))) current[name] = value;
    }
    if (current.overall && alt && ['East','West'].includes(group.abbreviation) &&
        group.abbreviation[0] === alt.conferenceAbbrev && stats.playoffSeed === alt.conferenceSequence &&
        stats.gamesPlayed === alt.gamesPlayed && stats.points === alt.points) {
      const [wins,losses,otLosses] = current.overall;
      current.table = {team:teamName(key),conference:group.abbreviation,rank:stats.playoffSeed,
        played:stats.gamesPlayed,wins,losses,otLosses,points:stats.points};
    }
    if (Object.keys(current).length) result.set(key,current);
  }
  return result;
}

export function internationalHockey(game, matchups, rows, updatedAt) {
  // 訪客盤時間可能晚幾分鐘，只接同台北日、同主客且唯一的一場。
  const candidates = matchups.filter(row => row.league?.id === 1456 && row.type === 'matchup' &&
    row.parentId == null && row.units === 'Regular' && !row.isLive && timeOf(row.startTime) &&
    day(row.startTime) === day(game.start) && Math.abs(Date.parse(row.startTime)-Date.parse(game.start)) <= 900000 &&
    same(sides.map(side => teamKey(row.participants?.find(p => p.alignment === side)?.name)),game.teams));
  if (candidates.length !== 1) return {};
  const [match] = candidates;
  const result = {};
  for (const [period,scope] of [[6,'regulation'],[0,'includingExtra']]) {
    const markets = {};
    for (const kind of ['moneyline','spread','total']) {
      const open = rows.filter(row => row.matchupId === match.id && row.period === period &&
        row.type === kind && !row.isLive && row.isAlternate === false && row.status === 'open');
      if (open.length !== 1) continue;
      const [market] = open;
      const options = kind === 'total' ? ['over','under'] : kind === 'moneyline' && period === 6 ?
        ['home','away','draw'] : ['home','away'];
      const line = kind === 'moneyline' ? null :
        amount(market.prices?.find(row => row.designation === options[0])?.points);
      if (kind !== 'moneyline' && line === null) continue;
      const prices = Object.fromEntries(options.flatMap(side => {
        const price = americanPrice(market.prices?.find(row => row.designation === side)?.price);
        return price === undefined ? [] : [[side,price]];
      }));
      if (options.every(side => Object.hasOwn(prices,side))) markets[kind] = {line,prices};
    }
    if (Object.keys(markets).length) result[scope] = {updatedAt,markets};
  }
  return result;
}

export {same, gameKey};

export function hockeyInjuries(game, espn, alternate, missing) {
  if (game.status !== 'scheduled' || timeOf(alternate?.startTime) !== game.start) return [];
  return game.teams.map((team,i) => {
    const side = alternate[sides[i]+'Competitor'];
    if (teamKey(side?.symbolicName ?? side?.name) !== team) return [];
    const ids = new Set((side.lineups?.members ?? []).filter(row => row.statusText === 'Missing' && row.injury).map(row => row.id));
    const independent = (alternate.members ?? []).filter(row => row.competitorId === side.id && ids.has(row.id));
    const injuries = espn?.injuries?.find(row => String(row.id) === game.teamIds[i] && teamKey(row.displayName) === team);
    return (injuries?.injuries ?? []).flatMap(row => {
      const name = row.athlete?.displayName;
      if (!name || !['Injured Reserve','Out'].includes(row.status) ||
          !independent.some(member => nameKey(member.name) === nameKey(name))) return [];
      const localized = players.nhl?.[team]?.[name];
      if (!localized) { missing.add(team + ' / ' + name); return []; }
      return [localized];
    });
  });
}

export function hockeyTeamStats(game, summary, rail) {
  const first = game.teams.map(team => {
    const row = summary?.boxscore?.teams?.find(entry => teamKey(entry.team?.abbreviation) === team);
    return Object.fromEntries((row?.statistics ?? []).map(stat => [stat.name,amount(stat.displayValue)]));
  });
  const read = category => {
    const row = rail?.teamGameStats?.find(stat => stat.category === category);
    return [row?.awayValue,row?.homeValue];
  };
  const shots = read('sog'), penalties = read('pim'), powerPlay = read('powerPlay');
  const result = {};
  if (same(shots,first.map(x => x.shotsTotal))) result.shots = shots;
  if (same(penalties,first.map(x => x.penaltyMinutes))) result.penaltyMinutes = penalties;
  if (same(powerPlay,first.map(x => `${x.powerPlayGoals}/${x.powerPlayOpportunities}`))) result.powerPlay = powerPlay;
  const faceoffs = read('faceoffWinningPctg').map(value => Number.isFinite(value) ? Math.round(value*1000)/10 : null);
  if (faceoffs.every(value => value !== null) && same(faceoffs,first.map(x => x.faceoffPercent))) result.faceoffs = faceoffs;
  return result;
}
