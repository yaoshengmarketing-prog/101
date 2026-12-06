import { setTimeout as delay } from 'node:timers/promises';
import { nbaFinals } from './build-cover-rates.mjs';
import { footballCsv, footballSources, goals, plain } from './football-pregame-sources.mjs';
import { finalScore, parseTaiwanList } from './odds.mjs';
import { easternDay, easternStart, eligibleFootballStage, fotmobGames, fotmobPage, scoreboard, shift } from './sports.mjs';
import { LEDGER_SEASON, ledgerLeagues, matchLedgerFixture, nflTeams } from './cover-ledger.mjs';
import live from '../assets/live.js';

const userAgent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const bbref = 'www.basketball-reference.com';
const lottery = 'www.esportslottery.com.tw';
const bannedStatus = /CANCEL|POSTPON|ABANDON|FORFEIT/i;
const iso = value => Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;

export function auditRequester(fetcher, wait = delay) {
  const starts = new Map();
  return async (url, type, parse) => {
    const host = new URL(url).hostname;
    const interval = host === bbref ? 4000 : host === lottery ? 400 : 150;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const now = Date.now();
        const start = Math.max(now,starts.get(host) ?? 0);
        starts.set(host,start + interval);
        if (start > now) await wait(start - now);
        // 這兩站的請求是循序的。以實際開始時間為準，避免計時器延後時縮短下一次間隔。
        if (host === bbref || host === lottery) starts.set(host,Date.now() + interval);
        const response = await fetcher(url,{
          headers:{ 'User-Agent':userAgent, Accept:'application/json,text/html;q=0.9,*/*;q=0.1' },
          signal:AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return parse(await response[type]());
      } catch (error) {
        if (attempt === 1) throw new Error(url + '：' + error.message,{cause:error});
      }
    }
  };
}

export function parseScoreboard(payload, league, scheduleDate) {
  if (!Array.isArray(payload?.events)) throw new Error('找不到 ESPN 賽程列表');
  const nba = league.id === 'nba', nfl = league.id === 'nfl';
  const events = payload.events.filter(event => {
    if (!eligibleFootballStage(event,league)) return false;
    const status = event.status?.type ?? event.competitions?.[0]?.status?.type;
    if (!status) throw new Error('ESPN 賽事狀態缺失：' + event.id);
    if (!status.completed || bannedStatus.test(status.name ?? '')) return false;
    const season = event.season ?? payload.season;
    if (nba) return Number(season?.type) === 2 && Number(season?.year) === LEDGER_SEASON + 1;
    if (nfl) return Number(season?.type) === 2 && Number(season?.year) === LEDGER_SEASON;
    return season?.year == null || Number(season.year) === LEDGER_SEASON;
  });
  if (nba) {
    const metadata = new Map(events.map(event => [String(event.id),event]));
    return nbaFinals({events},scheduleDate).map(({date,...game}) => {
      const event = metadata.get(game.id);
      const endedAt = iso(event.competitions?.[0]?.endDate ?? event.endDate);
      return { ...game, league:league.id, scheduleDate:date, start:iso(game.start), endedAt };
    });
  }
  return events.flatMap(event => {
    const competition = event.competitions?.[0];
    const sides = ['away','home'].map(side => competition?.competitors?.find(row => row.homeAway === side));
    const names = sides.map(row => nfl ? row?.team?.abbreviation : row?.team?.id);
    const result = nfl ? null : live.footballResult(competition);
    // 沒有可核對的正規比分時，等單場細節補足再結算。
    if (result?.extended && !result.regulationScore) return [];
    const score = result?.regulationScore ?? sides.map(row => goals(row?.score));
    const start = iso(event.date), endedAt = iso(competition?.endDate ?? event.endDate);
    if (!event.id || !start || names.some(name => !name) || !finalScore(score)) {
      throw new Error('ESPN 完賽欄位不完整：' + event.id);
    }
    const [away,home] = names.map(String);
    const week = nfl ? Number(event.week?.number ?? payload.week?.number) : null;
    return [{ id:String(event.id), league:league.id, start, endedAt, away, home, score, scheduleDate,
      ...(week >= 1 && week <= 18 ? {week} : {}) }];
  });
}

export async function fetchSchedule(request, jobs) {
  const result = [];
  for (let index = 0; index < jobs.length; index += 6) {
    const batch = await Promise.allSettled(jobs.slice(index,index + 6).map(({league,date}) =>
      request(scoreboard(league,date),'json',value => parseScoreboard(value,league,date))));
    const failed = batch.find(row => row.status === 'rejected');
    if (failed) throw failed.reason;
    for (const row of batch) result.push(...row.value);
  }
  return result;
}

export function scoreDates(league, today, previous, through) {
  const first = !previous ? league.openingDay : [league.openingDay,shift(today,-3)].sort().at(-1);
  const dates = new Set();
  for (let date = first; date <= today; date = shift(date,1)) dates.add(date);
  if (through && through < today) {
    for (let date = [league.openingDay,shift(through,1)].sort().at(-1); date <= today; date = shift(date,1)) dates.add(date);
  }
  for (const game of previous?.games ?? []) {
    if (game.scheduleDate <= today && (game.scoreCheck !== 'match' || game.excludeReasons.includes('vanished_from_schedule'))) {
      dates.add(game.scheduleDate);
    }
  }
  return [...dates].sort();
}

const months = new Intl.DateTimeFormat('en',{month:'long',timeZone:'America/New_York'});
const nbaMonth = game => months.format(new Date(game.start)).toLowerCase();

export function parseBasketballReference(html, names) {
  if (!html.includes('data-stat="date_game"')) throw new Error('找不到 Basketball Reference 賽程');
  const codes = new Map(Object.entries(names).map(([key,row]) => [row.english,key]));
  codes.set('Los Angeles Clippers',codes.get('LA Clippers'));
  return [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].flatMap(([,row]) => {
    const cell = stat => plain(row.match(new RegExp(`data-stat="${stat}"[^>]*>([\\s\\S]*?)<\\/(?:td|th)>`))?.[1] ?? '');
    const rawDate = row.match(/data-stat="date_game"[^>]*\bcsk="(\d{4})(\d{2})(\d{2})/)?.slice(1);
    const date = rawDate?.join('-') ?? iso(cell('date_game'))?.slice(0,10);
    const start = date && easternStart(date,cell('game_start_time'));
    const away = codes.get(cell('visitor_team_name')), home = codes.get(cell('home_team_name'));
    const score = [goals(cell('visitor_pts')),goals(cell('home_pts'))];
    return start && away && home && finalScore(score) && !bannedStatus.test(cell('game_remarks')) ?
      [{date,start,away,home,score}] : [];
  });
}

const nflCodes = new Map(Object.values(nflTeams).map(([code,name]) => [name,code]));

// NFL.com embeds the objects in a JavaScript string. Read balanced JSON objects, without evaluating the page script.
function jsonObject(text, from) {
  const tokens = /"(?:\\.|[^"\\])*"|[{}]/gs;
  tokens.lastIndex = from;
  let depth = 0;
  for (let token; (token = tokens.exec(text));) {
    if (token[0] === '{') depth++;
    if (token[0] === '}' && --depth === 0) {
      try { return JSON.parse(text.slice(from,tokens.lastIndex)); }
      catch { return null; }
    }
  }
  return null;
}

export function parseNflSchedule(html) {
  const text = html.replaceAll('&quot;','"').replaceAll('\\"','"');
  const summaries = [...text.matchAll(/"summary"\s*:\s*(?=\{)/g)];
  return summaries.flatMap((match,index) => {
    const game = text.slice(match.index + match[0].length,summaries[index + 1]?.index);
    const summary = jsonObject(game,0);
    if (summary?.phase !== 'FINAL') return [];
    const name = side => {
      const team = new RegExp(`"${side}TeamStandings"\\s*:\\s*\\{\\s*"team"\\s*:\\s*(?=\\{)`).exec(game);
      const identity = team && jsonObject(game,team.index + team[0].length);
      return identity?.id && identity.id === summary[side + 'Team']?.teamId ? nflCodes.get(identity.fullName) : null;
    };
    const away = name('away'), home = name('home'), start = iso(summary.startTime);
    const score = [summary.awayTeam?.score?.total,summary.homeTeam?.score?.total];
    return start && away && home && finalScore(score) ? [{start,away,home,score}] : [];
  });
}

export function needsSecondary(game, previous) {
  return previous?.scoreCheck !== 'match' || game.away !== previous.away || game.home !== previous.home ||
    game.score.some((value,index) => value !== previous.espn[index]) ||
    !matchLedgerFixture([{ ...previous, id:null }],game);
}

export async function secondaryLookup(league, games, request, optional, names) {
  if (!games.length) return () => null;
  if (league === 'nba') {
    const rowsByMonth = new Map();
    for (const month of new Set(games.map(nbaMonth))) {
      const url = `https://${bbref}/leagues/NBA_${LEDGER_SEASON + 1}_games-${month}.html`;
      rowsByMonth.set(month,await optional(() => request(url,'text',html => parseBasketballReference(html,names))) ?? []);
    }
    return game => matchLedgerFixture((rowsByMonth.get(nbaMonth(game)) ?? []).filter(row => row.date === easternDay(game.start)),game);
  }
  if (league === 'nfl') {
    const rowsByWeek = new Map();
    for (const week of new Set(games.map(game => game.week).filter(Boolean))) {
      const url = `https://www.nfl.com/schedules/${LEDGER_SEASON}/REG${week}/`;
      rowsByWeek.set(week,await optional(() => request(url,'text',parseNflSchedule)) ?? []);
    }
    return game => matchLedgerFixture(rowsByWeek.get(game.week) ?? [],game);
  }
  const [division] = footballSources[league] ?? [];
  if (!division) {
    const config = ledgerLeagues.find(row => row.id === league);
    const rows = await optional(() => request(config.backup,'text',html => {
      const page = fotmobPage(html);
      const fixtures = new Map(page.fixtures?.allMatches?.map(row => [String(row.id),row.status]) ?? []);
      return fotmobGames(page,config).flatMap(row => {
        const status = fixtures.get(row.id.replace(/^fotmob-/,''));
        if (row.status !== 'final' || !finalScore(row.score) || /extra|penalt|aet/i.test(status?.reason?.long ?? '') ||
            status?.awarded || !row.away.id || !row.home.id) return [];
        return [{away:row.away.id,home:row.home.id,start:row.start,score:row.score}];
      });
    }));
    return game => matchLedgerFixture(rows ?? [],game);
  }
  const season = String(LEDGER_SEASON).slice(-2) + String(LEDGER_SEASON + 1).slice(-2);
  const url = `https://football-data.co.uk/mmz4281/${season}/${division}.csv`;
  const rows = await optional(() => request(url,'text',text => {
    const scores = footballCsv(text,division);
    if (!scores) throw new Error('足球 CSV 缺少比分欄位');
    const closing = footballCsv(text,division,{closingOnly:true}) ?? [];
    const byTeams = new Map(closing.map(row => [row.awayId + '/' + row.homeId,row]));
    return scores.map(row => {
      const line = byTeams.get(row.awayId + '/' + row.homeId);
      return { away:row.awayId, home:row.homeId, start:row.start, score:[row.awayGoals,row.homeGoals],
        spread:line?.spread, total:line?.total };
    });
  }));
  return game => matchLedgerFixture(rows ?? [],game);
}

export async function finishedList(sport, dates, request) {
  const games = new Map(), seen = new Set();
  let path = '/events?sport=' + sport, cutoff = null;
  while (path && seen.size < 5 && !seen.has(path)) {
    seen.add(path);
    const page = await request('https://' + lottery + path,'text',parseTaiwanList);
    for (const row of page.games) games.set(row.path,row);
    const oldest = page.games.filter(row => row.final).map(row => row.date).sort()[0];
    if (oldest && (!cutoff || oldest < cutoff)) cutoff = oldest;
    path = page.nextFinished;
    if (cutoff && [...dates].every(date => date > cutoff)) break;
  }
  // 最舊一日仍可能跨頁，只有讀完整個分頁或越過目標日期才能確認缺席。
  const coveredDates = new Set([...dates].filter(date => !path || (cutoff && date > cutoff)));
  return { games:[...games.values()], coveredDates };
}
