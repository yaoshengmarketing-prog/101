import lotteryEnglishAliases from './lottery-football-teams.json' with { type:'json' };
import catalog from '../data/team-names.json' with { type:'json' };
import oddsTeamAliases from '../data/odds-team-aliases.json' with { type:'json' };
import format from '../assets/format.js';
import { footballOddsAliases as aliases, footballTeams } from './football-catalog.mjs';
import { day, shift, footballKey, isKnownNbaTeam } from './sports.mjs';
import { lotteryLeague } from './lottery-leagues.mjs';
import { lotteryPrice, lotterySide } from './lottery-markets.mjs';
import { previewFootballOdds, SCOREBOARD } from '../../../football/scripts/official-odds.mjs';

export const pinnacle = 'https://guest.api.arcadia.pinnacle.com/0.1/leagues/';
export const leagueIds = { nba:487, 'eng.1':1980, 'esp.1':2196, 'ita.1':2436, 'ger.1':1842, 'fra.1':2036,
  'uefa.champions':2627, 'uefa.europa':2630, 'jpn.1':2157, 'aus.1':1766 };
const officialLeagues = { '26032':'uefa.champions', '26552':'jpn.1', '25835':'aus.1' };
const clean = entries => Object.fromEntries(entries.filter(([,value]) => value != null));
const present = value => Object.keys(value).length ? value : undefined;
const number = value => /^[+-]?\d+(?:\.\d+)?$/.test(String(value ?? '').trim()) ? Number(value) : undefined;
const strip = html => html.replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').trim();
const array = value => {
  if (!Array.isArray(value)) throw new Error('盤口資料格式無效');
  return value;
};

export function americanPrice(value) {
  const price = number(value);
  if (!price) return undefined;
  return Math.round(100 * (1 + (price > 0 ? price / 100 : 100 / -price))) / 100;
}

export function espnMarket(odds) {
  const row = Array.isArray(odds) && odds.find(entry => /draftkings/i.test(entry?.provider?.name ?? ''));
  if (!row) return undefined;
  const price = (value,side) => americanPrice(value?.[side]?.close?.odds ?? value?.[side]?.open?.odds);
  const spreadPrice = present(clean([['home',price(row.pointSpread,'home') ?? americanPrice(row.homeTeamOdds?.spreadOdds)],
    ['away',price(row.pointSpread,'away') ?? americanPrice(row.awayTeamOdds?.spreadOdds)]]));
  const totalPrice = present(clean(['over','under'].map(side => [side,price(row.total,side) ?? americanPrice(row[side + 'Odds'])])));
  const moneyline = present(clean([
    ['home',price(row.moneyline,'home') ?? americanPrice(row.homeTeamOdds?.moneyLine)],
    ['away',price(row.moneyline,'away') ?? americanPrice(row.awayTeamOdds?.moneyLine)],
    ['draw',price(row.moneyline,'draw') ?? americanPrice(row.drawOdds?.moneyLine ?? row.drawOdds)]
  ]));
  const legacySpread = number(row.spread);
  const spread = number(String(row.pointSpread?.home?.close?.line ?? row.pointSpread?.home?.open?.line ?? '').replace(/^PK$/i,'0'))
    ?? (legacySpread === undefined ? undefined : row.homeTeamOdds?.favorite === true ? -Math.abs(legacySpread) :
      row.awayTeamOdds?.favorite === true ? Math.abs(legacySpread) : legacySpread);
  const total = number(String(row.total?.over?.close?.line ?? row.total?.over?.open?.line ?? '').replace(/^o\s*/i,''))
    ?? number(row.overUnder);
  return present(clean([['spread',spread],['total',total],['moneyline',moneyline],
    ['spreadPrice',spreadPrice],['totalPrice',totalPrice]]));
}

function pinnacleMarket(odds, market) {
  if (!Array.isArray(market.prices)) return;
  const type = market.type === 'team_total' ? 'total' : market.type;
  const prices = clean(market.prices.filter(price => price &&
    (type === 'total' ? ['over','under'] : ['home','away','draw']).includes(price.designation))
    .map(price => [price.designation,americanPrice(price.price)]));
  if (type === 'moneyline') {
    if (present(prices)) odds.moneyline = prices;
  } else {
    const points = number(market.prices.find(price => price?.designation === (type === 'spread' ? 'home' : 'over'))?.points);
    if (points === undefined) return;
    odds[type] = points;
    if (present(prices)) odds[type + 'Price'] = prices;
  }
}

export function pinnacleMarkets(matchups, markets, nfl = false) {
  const periods = nfl ? [0,1,3] : [0];
  const types = nfl ? ['moneyline','spread','total','team_total'] : ['moneyline','spread','total'];
  const grouped = Map.groupBy(markets.filter(row => row && periods.includes(row.period) && row.isAlternate === false &&
    types.includes(row.type) && (!nfl || !row.status || row.status === 'open')),row => row.matchupId);
  return matchups.filter(row => row?.type === 'matchup' && row.parentId == null && row.units === 'Regular' &&
    (!nfl || row.league?.id === 889 && row.isLive !== true) &&
    Number.isFinite(Date.parse(row.startTime)) && Array.isArray(row.participants)).flatMap(row => {
    const name = side => row.participants.find(p => p?.alignment === side)?.name;
    const home = name('home'), away = name('away');
    if (typeof home !== 'string' || typeof away !== 'string') return [];
    const odds = {};
    const marketStatus = {};
    const half = {}, first = {}, teamTotals = { away:{}, home:{} };
    for (const market of grouped.get(row.id) ?? []) {
      if (!nfl) {
        if (market.status === 'open') marketStatus[market.type] = 'available';
        else if (['suspended','closed'].includes(market.status)) marketStatus[market.type] = 'suspended';
      }
      if (market.type === 'team_total') {
        if (market.period === 0 && ['away','home'].includes(market.side)) pinnacleMarket(teamTotals[market.side],market);
      } else pinnacleMarket(market.period === 1 ? half : market.period === 3 ? first : odds,market);
    }
    if (nfl) {
      const other = clean([['half',present(half)],['first',present(first)],
        ['awayTotal',present(teamTotals.away)],['homeTotal',present(teamTotals.home)]]);
      if (present(other)) odds.markets = other;
    }
    return [{ home,away,start:row.startTime,odds:present(odds),...(nfl ? {} : {marketStatus}) }];
  });
}

export function nflTaiwanOdds(rows, game) {
  const matches = rows.filter(row => day(row.start) === day(game.start) &&
    Math.abs(Date.parse(row.start) - Date.parse(game.start)) <= 15*60_000 &&
    ['away','home'].every(side => {
      const keys = teamKeys(row[side], 'nfl', 'taiwan');
      const team = game[side];
      if (keys.length > 1) return false;
      if (team.key && keys.length) return keys[0] === team.key;
      return row[side]?.trim() === team.name || keys.length === 1 &&
        teamKeys(team.name, 'nfl', 'taiwan')[0] === keys[0];
    }));
  if (matches.length !== 1 || !matches[0].taiwan) return undefined;
  const { capturedAt, taiwan:{ code, open, close, markets } } = matches[0];
  return { ...close, code, open, ...(Number.isFinite(Date.parse(capturedAt)) ? { capturedAt } : {}),
    markets:markets?.filter(row => ['60','66','68','235','236','227','228'].includes(String(row.code)) ||
      format.isNflTouchdownMarket(row)) ?? [] };
}

export async function collectNflInternational(games, request, missing) {
  if (!games.length) return new Map();
  const load = root => Promise.all(['matchups','markets/straight'].map(path =>
    request('nfl.odds.' + path.split('/')[0],'Pinnacle',root + '/' + path,JSON.parse,array,undefined,1)));
  let [matchups, markets] = await load(pinnacle + '889');
  if (matchups.data === null || markets.data === null) {
    [matchups, markets] = await load(new URL('../sports/15',pinnacle).href);
  }
  if (matchups.data === null || markets.data === null) return null;
  const rows = pinnacleMarkets(matchups.data,markets.data,true);
  for (const row of rows) for (const name of [row.away,row.home]) {
    if (!teamKeys(name,'nfl','international').length) missing.add('nfl 國際 ' + name);
  }
  return new Map(games.flatMap(game => {
    const odds = matchOdds(game,rows,'nfl','international')?.row.odds;
    return odds ? [[game.id,{ ...odds, source:'pinnacle' }]] : [];
  }));
}

export const nflInternationalHistory = season => 'nfl-pinnacle-' + season + '.json';

const taiwanListLinks = html => html.matchAll(/<a\b[^>]*\shref="(\/events\?[^"]+)"[^>]*>([\s\S]*?)<\/a>/g);

export function parseTaiwanList(html, {allLeagues = false} = {}) {
  if (!/data-event-details|接下來的賽事|今日賽程/.test(html)) throw new Error('找不到賽事清單');
  // 串流頁面有時將同一張卡的主隊或詳情連結放在後面的片段。
  const links = new Map([...html.matchAll(/<div hidden id="S:([\da-f]+)">(<a\b[^>]*>[\s\S]*?<\/a>)<\/div><script>[^<]*?\$RS\("S:\1","P:([\da-f]+)"\)/g)]
    .map(([, ,link,id]) => [id,link]));
  html = html.replace(/<template id="P:([\da-f]+)"><\/template>/g,(placeholder,id) => links.get(id) ?? placeholder);
  const games = [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].flatMap(([,card]) => {
    const path = card.match(/data-event-details="true"[^>]*href="(\/events\/([a-z_]+)\/(\d{4}-\d{2}-\d{2})\/[\w-]+-(\d+))"/);
    const start = card.match(/<time\b[^>]*datetime="([^"]+)"/i)?.[1];
    const meta = strip(card.match(/<span class="events_league[^"]*">([\s\S]*?)<\/div>/)?.[1] ?? '');
    const [,tournament,status = meta.match(/未開賽|已結束/)?.[0]] = meta.split('·').map(value => value.trim());
    const team = side => strip(card.match(new RegExp('<(?:a|span)[^>]*class="editorial_' + side + '__[^"]*"[^>]*>([\\s\\S]*?)</(?:a|span)>'))?.[1] ?? '');
    const away = team('away'), home = team('home');
    if (!path || !away || !home || !Number.isFinite(Date.parse(start))) return [];
    const [url,sport,date,code] = path.slice(1);
    const name = tournament ?? meta.replace(/\s*(?:未開賽|已結束)$/, '');
    const league = sport === 'football' ? officialFootballLeague({tournamentname:name}) :
      sport === 'basketball' && lotteryLeague(name) === 'nba' ? 'nba' :
      sport === 'ice_hockey' && lotteryLeague(name) === 'nhl' ? 'nhl' : undefined;
    if (allLeagues) return [{path:url,sport,date,code,start,league,tournament,status,away,home}];
    if (!league || !['未開賽','已結束'].includes(status)) return [];
    return [{path:url,date,code,start,league,away,home,final:status === '已結束'}];
  });
  let next, nextFinished, unknownNext;
  for (const [,attrs,nav] of html.matchAll(/<nav\b([^>]*)>([\s\S]*?)<\/nav>/g)) {
    const label = attrs.match(/\saria-label="([^"]+)"/)?.[1] ?? '';
    const classes = attrs.match(/\sclass="([^"]+)"/)?.[1].split(/\s+/) ?? [];
    if (!label.includes('分頁') && !classes.includes('pagination')) continue;
    const link = [...taiwanListLinks(nav)].find(([, ,title]) => /^下一頁(?:\s*[→›»])?$/.test(strip(title)));
    if (!link) continue;
    const href = strip(link[1]);
    const {searchParams,hash} = new URL(href,SCOREBOARD);
    const schedule = /賽前|未開賽|接下來|賽程/.test(label) ||
      hash === '#today-schedule' || searchParams.has('scheduleOffset');
    if (/歷史|完賽|已結束|比分|賽果/.test(label) || hash === '#confirmed-results' ||
        (hash !== '#today-schedule' && Number(searchParams.get('scoreOffset')) > 0) ||
        (!schedule && Number(searchParams.get('pastOffset')) > 0)) {
      // 既有的完賽讀取流程仍可沿用原本的已結束分頁。
      if (label.includes('已結束')) nextFinished ??= href;
    } else if (schedule || label.endsWith('賽事分頁') || searchParams.has('offset')) {
      next ??= href;
    } else {
      unknownNext ??= href;
    }
  }
  const fullList = [...taiwanListLinks(html)].find(([, ,title]) => strip(title).startsWith('完整賽程'))?.[1];
  return {games,next,nextFinished,unknownNext,fullList:fullList && strip(fullList)};
}

export function parseTaiwanMarket(html, code) {
  const tables = new Map();
  for (const [,title,table] of html.matchAll(/<h3\b[^>]*>(讓分|不讓分|大小分)<\/h3>\s*<table\b[^>]*>([\s\S]*?)<\/table>/g)) {
    const rows = [...table.matchAll(/<tr>\s*<th\b[^>]*>([^<]+)<\/th>\s*<td\b[^>]*>([^<]+)<\/td>\s*<td\b[^>]*>([^<]+)<\/td>\s*<\/tr>/g)];
    tables.set(title,tables.has(title) ? null : new Map(rows.map(([,label,open,latest]) => [label,[number(open),number(latest)]])));
  }
  const snapshot = index => {
    const read = (market,label) => tables.get(market)?.get(label)?.[index];
    const prices = (market, labels) => present(clean(labels.map(([key,label]) => [key,read(market,label)])));
    const sides = [['home','主隊'],['away','客隊'],['draw','和局']];
    return clean([['spread',read('讓分','盤口')],['total',read('大小分','盤口')],
      ['moneyline',prices('不讓分',sides)],['spreadPrice',prices('讓分',sides)],
      ['totalPrice',prices('大小分',[['over','大'],['under','小']])]]);
  };
  const latest = snapshot(1), {spread,total,moneyline} = snapshot(0);
  const open = present(clean(Object.entries({spread,total,moneyline})));
  return present(latest) || open ? { code,...latest,...(open ? {open} : {}) } : null;
}

const tournamentName = name => typeof name === 'string' ? name.trim() || undefined : name ?? undefined;
const footballMainline = row => row.ismainline === true && !row.is4inrunning;

export function officialFootballLeague({ idfotournament, tournamentname } = {}) {
  const known = Object.hasOwn(officialLeagues,idfotournament) ? officialLeagues[idfotournament] : undefined;
  const name = tournamentName(tournamentname);
  if (name === undefined) return known;
  const league = lotteryLeague(name);
  return league && league !== 'nba' && Object.hasOwn(leagueIds,league) && (!known || known === league) ? league : undefined;
}

export function officialFootballTournament(event, markets = (event.markets ?? []).filter(footballMainline)) {
  return {
    idfotournament:event.idfotournament ?? markets.find(row => row.idfotournament != null)?.idfotournament,
    tournamentname:tournamentName(event.tournamentname) ??
      markets.find(row => tournamentName(row.tournamentname) !== undefined)?.tournamentname
  };
}

export function parseOfficialFootball(payload) {
  if (payload.errorType === 'CONTENT_NOT_FOUND') return [];
  return array(payload.data).flatMap(event => {
    const markets = (event.markets ?? []).filter(footballMainline);
    const first = markets[0];
    if (!first) return [];
    const tournament = officialFootballTournament(event,markets);
    const league = officialFootballLeague(tournament);
    const code = event.listcode ?? first.listcode;
    const away = event.participantname_away?.trim(), home = event.participantname_home?.trim();
    if (!league || !/^\d+$/.test(code) || !away || !home ||
        !Number.isFinite(Date.parse(event.tsstart))) return [];
    const odds = {code};
    const suspended = [];
    for (const row of markets) {
      if ((row.listcode ?? code) !== code ||
          (row.idfotournament ?? tournament.idfotournament) !== tournament.idfotournament) continue;
      const handicap = /^14\/hcp=(\d+):(\d+)$/.exec(row.externalreference);
      const total = /^18\/total=(\d+(?:\.\d+)?)$/.exec(row.externalreference);
      const kind = handicap ? 'spread' : total ? 'total' :
        row.name?.trim() === '不讓分' || row.name?.trim() === '1x2' && row.externalreference === '1' ? 'moneyline' : null;
      if (!kind) continue;
      if (!row.istradable || row.idfobolifestate !== 'O') { suspended.push(kind); continue; }
      const prices = {};
      for (const selection of row.selections ?? []) {
        const side = lotterySide(selection, kind === 'spread' ? '14' : '1', kind === 'total', {away,home});
        const price = lotteryPrice(selection);
        if (side && price && selection.istradable !== false && !selection.idfoselectionsuspensiontype)
          prices[side] = Math.round(price*100)/100;
      }
      if (Object.keys(prices).length !== (kind === 'total' ? 2 : 3)) continue;
      if (handicap) odds.spread = Number(handicap[1]) - Number(handicap[2]);
      if (total) odds.total = Number(total[1]);
      odds[kind === 'moneyline' ? kind : kind + 'Price'] = prices;
    }
    if (Object.keys(odds).length === 1 && !suspended.length) return [];
    if (suspended.length) odds.suspended = [...new Set(suspended)];
    return [{ league, away, home, start:event.tsstart, odds }];
  });
}

const englishAliases = new Map(Object.entries(aliases.english).map(([key,value]) => [footballKey(key),footballKey(value)]));
const english = name => englishAliases.get(footballKey(name)) ?? footballKey(name);
const lotteryFootballAliases = Map.groupBy(Object.entries(lotteryEnglishAliases),([name]) => footballKey(name));
const footballAliasesByName = new Map();
for (const [id,row] of Object.entries(oddsTeamAliases.footballByEspnId ?? {})) {
  for (const alias of row.aliases) {
    footballAliasesByName.set(alias,[...new Set([...(footballAliasesByName.get(alias) ?? []),id])]);
  }
}
const isFootballLeague = league => league !== 'nba' && league !== 'nfl';
const ambiguousFootballIds = name => {
  const value=typeof name === 'string' ? name.trim() : '';
  return Object.hasOwn(oddsTeamAliases.ambiguousFootball ?? {},value) ? oddsTeamAliases.ambiguousFootball[value] : [];
};

function teamKeys(name, league, kind) {
  const rows = Object.entries(league === 'nba' || league === 'nfl' ? catalog[league] : footballTeams);
  name = name?.trim();
  if (!name) return [];
  if (kind === 'taiwan') {
    const keys = rows.filter(([,row]) => league === 'nba' ? row.taiwan && name.endsWith(row.taiwan) :
      row.taiwan === name).map(([key]) => key);
    if (isFootballLeague(league)) {
      // 單寫「米蘭」可能指 AC米蘭或國際米蘭，只能依該場賽事的 ESPN 球隊編號判斷。
      if (ambiguousFootballIds(name).length) return [];
      const byId = footballAliasesByName.get(name) ?? [];
      if (byId.length) return [...new Set([...keys,...byId])];
    }
    if (keys.length) return keys;
    if (league !== 'nba' && league !== 'nfl' && aliases.taiwan[name]) return [aliases.taiwan[name]];
  }
  const normalized = english(name);
  if (!normalized) return [];
  const keys = rows.filter(([,row]) => [row.english,row.sourceName].some(value => value && english(value) === normalized))
    .map(([key]) => key);
  const alternate = kind === 'taiwan' && league !== 'nba' && league !== 'nfl' &&
    lotteryFootballAliases.get(footballKey(name));
  return alternate ? [...new Set([...keys,...alternate.map(([,id]) => id)])] : keys;
}

export const taiwanTeamsMapped = row => ['away','home'].every(side => teamKeys(row[side],row.league,'taiwan').length === 1);

export function matchOdds(game, rows, league, kind) {
  const keyByCode = league === 'nba' || league === 'nfl';
  const matches = [];
  for (const row of rows) {
    const difference = Math.abs(Date.parse(game.start) - Date.parse(row.start));
    if (!(difference <= 3*3600000)) continue;
    const keys = [teamKeys(row.away,league,kind),teamKeys(row.home,league,kind)];
    const isTeam = (side,index) => {
      const team = game[side];
      return keys[index].length === 1 && keys[index][0] === String(keyByCode ? team.key : team.id) ||
        kind === 'international' && (!keys[index].length || !team.id && !keyByCode) &&
        [team.sourceName,keyByCode ? catalog[league][team.key]?.english : team.key].some(value =>
          value && english(value) === english(index ? row.home : row.away));
    };
    if (kind === 'taiwan' && isFootballLeague(league)) {
      const ambiguous = [ambiguousFootballIds(row.away),ambiguousFootballIds(row.home)];
      if (ambiguous[0].length || ambiguous[1].length) {
        if (ambiguous[0].length && ambiguous[1].length) continue;
        const first = ambiguous[0].length ? 'away' : 'home';
        const second = first === 'away' ? 'home' : 'away';
        const index = first === 'away' ? 0 : 1;
        const otherIndex = 1 - index;
        const fits = (side,otherSide) => {
          const team=game[side], other=game[otherSide];
          return team && other && ambiguous[index].includes(String(team.id)) &&
            String(team.id) !== String(other.id) && isTeam(otherSide,otherIndex);
        };
        if (fits(first,second)) matches.push({row,reversed:false,difference});
        if (fits(second,first)) matches.push({row,reversed:true,difference});
        continue;
      }
    }
    if (isTeam('away',0) && isTeam('home',1)) matches.push({ row, reversed:false,difference });
    if (kind === 'taiwan' && isTeam('home',0) && isTeam('away',1)) matches.push({ row,reversed:true,difference });
  }
  matches.sort((a,b) => a.difference - b.difference);
  return matches.length && matches[0].difference !== matches[1]?.difference ? matches[0] : null;
}

export function reverseMarket(market) {
  const flip = prices => clean([['home',prices.away],['away',prices.home],['draw',prices.draw]]);
  return { ...market, ...(market.spread !== undefined ? {spread:-market.spread} : {}),
    ...(market.moneyline ? {moneyline:flip(market.moneyline)} : {}),
    ...(market.spreadPrice ? {spreadPrice:flip(market.spreadPrice)} : {}),
    ...(market.open ? {open:reverseMarket(market.open)} : {}) };
}

export async function collectOdds(league, games, date, asOf, request, missing, lists, observe) {
  if (!games.length) return new Map();
  const sport = league === 'nba' ? 'basketball' : 'football';
  const url = pinnacle + leagueIds[league];
  const loadList = async () => {
    const pending = [{path:'/events?sport=' + sport,finished:false}];
    const seen = new Set(), events = new Map();
    while (pending.length && seen.size < 5) {
      const {path,finished} = pending.shift();
      if (seen.has(path)) continue;
      seen.add(path);
      const {data} = await request('odds.taiwan.list.' + sport,'運彩戰情室',SCOREBOARD + path,value => value,parseTaiwanList);
      if (!data) continue;
      for (const row of data.games) events.set(row.path,row);
      if (!finished && data.next) pending.push({path:data.next,finished:false});
      if ((finished || seen.size === 1) && data.nextFinished &&
          !data.games.some(row => row.final && row.date < date)) {
        pending.push({path:data.nextFinished,finished:true});
      }
    }
    return [...events.values()];
  };
  if (!lists.has(sport)) lists.set(sport,loadList());
  const [matchups,markets,events] = await Promise.all([
    request(league + '.odds.matchups','Pinnacle',url + '/matchups',JSON.parse,array),
    request(league + '.odds.markets','Pinnacle',url + '/markets/straight',JSON.parse,array),
    lists.get(sport)
  ]);
  const international = pinnacleMarkets(matchups.data ?? [],markets.data ?? []);
  const taiwan = events.filter(row => row.league === league && [date,shift(date,1)].includes(row.date) &&
    (!row.final || asOf - Date.parse(row.start) <= 6*3600000));
  for (const [kind,rows] of [['international',international],['taiwan',taiwan]]) {
    for (const row of rows) for (const name of [row.away,row.home]) {
      if (!teamKeys(name,league,kind).length) missing.add(`${league} ${kind === 'taiwan' ? '運彩' : '國際'} ${name}`);
    }
  }
  return new Map(await Promise.all(games.map(async game => {
    const pinRow = matchOdds(game,international,league,'international')?.row;
    const pin = pinRow?.odds;
    const market = pin ?? game.espnOdds;
    const internationalMarket = league === 'nba' && market ? {...market,source:pin ? 'pinnacle' : 'espn-draftkings'} : market;
    const match = matchOdds(game,taiwan.filter(row => row.final === (game.status === 'final')),league,'taiwan');
    const response = match && await request(league + '.odds.taiwan.' + game.id,'運彩戰情室',SCOREBOARD + match.row.path,
      value => value,html => parseTaiwanMarket(html,match.row.code));
    const local = response?.data && {
      ...(match.reversed ? reverseMarket(response.data) : response.data),
      ...(response.provenance?.updatedAt ? {capturedAt:response.provenance.updatedAt} : {})
    };
    if (observe && game.status === 'scheduled') {
      if (local) observe(game,local,'taiwan','taiwan-scoreboard',response.provenance?.updatedAt);
      if (pinRow) observe(game,pin,'international','pinnacle',markets.provenance?.updatedAt,pinRow.marketStatus);
      if (!pin && game.espnOdds) observe(game,game.espnOdds,'international','espn-draftkings');
    }
    return [game.id,clean([['taiwan',local ?? undefined],
      ['international',game.status === 'scheduled' ? internationalMarket : undefined]])];
  })));
}

export function capturedFootballMarket(game, snapshots, asOf) {
  const market = previewFootballOdds(game, snapshots, asOf);
  return market && {...market,capturedAt:snapshots[game.espnId].capturedAt};
}

export function latestTaiwanMarket(...markets) {
  const time = market => Number.isFinite(Date.parse(market.capturedAt)) ? Date.parse(market.capturedAt) : -Infinity;
  return markets.filter(Boolean).sort((a,b) => time(b)-time(a))[0];
}

export function freezeOdds(prior, incoming, locked) {
  const saved = prior ?? {};
  let taiwan = locked ? saved.taiwan : incoming?.taiwan ?? saved.taiwan;
  if (!locked && taiwan?.suspended?.length) {
    const {suspended,...current} = taiwan;
    for (const kind of suspended) {
      for (const key of kind === 'moneyline' ? [kind] : [kind,kind + 'Price']) {
        if (current[key] == null && saved.taiwan?.code === current.code && saved.taiwan?.[key] != null) current[key] = saved.taiwan[key];
      }
    }
    taiwan = {...current,suspended};
  }
  const markets = clean([
    ['taiwan',taiwan],
    ['international',locked ? saved.international : incoming?.international ?? saved.international]
  ]);
  return present(markets);
}

const sameFixture = (row,game,away = row.away,home = row.home) => (row.id && row.id === game.id) ||
  (away === game.away.key && home === game.home.key && Math.abs(Date.parse(row.start) - Date.parse(game.start)) <= 3*3600000);

export function findOddsHistory(rows, game) {
  return rows.find(row => row.id && row.id === game.id) ?? rows.find(row => sameFixture(row,game));
}

export const finalScore = score => Array.isArray(score) && score.length === 2 &&
  score.every(value => Number.isInteger(value) && value >= 0);

export function excludedGame(row, excluded, fixtures) {
  if (excluded?.has(row.id)) return true;
  return !!fixtures?.length && !!findOddsHistory(fixtures,{
    id:row.id, start:row.start,
    away:{key:row.awayId ?? row.away?.key ?? row.away}, home:{key:row.homeId ?? row.home?.key ?? row.home},
  });
}

export function archiveOdds(rows, game, league) {
  const prior = findOddsHistory(rows,game);
  if (!game.odds && !prior) return;
  const row = { id:prior?.id ?? game.id, league, start:game.start, away:game.away.key, home:game.home.key };
  for (const kind of ['taiwan','international']) {
    const market = game.odds?.[kind];
    const previous = prior?.[kind];
    if (!market && !previous) continue;
    if (!market) { row[kind] = previous; continue; }
    const {code,open,source,...close} = market;
    row[kind] = { ...(code ? {code} : {}), ...(source ? {source} : {}), open:previous?.open ?? open ?? close, close };
  }
  const score = game.extended ? game.regulationScore : game.score;
  row.score = game.status === 'final' && score ? score : prior?.score ?? null;
  if (!prior) rows.push(row);
  else rows[rows.indexOf(prior)] = row;
}

export function archivedOdds(rows, game) {
  const row = findOddsHistory(rows,game);
  if (!row) return undefined;
  return clean(['taiwan','international'].map(kind => {
    const market = row[kind];
    return [kind,market && { ...market.close,...(market.source ? {source:market.source} : {}),
      ...(kind === 'taiwan' ? {code:market.code,open:market.open} : {}) }];
  }));
}

export function archiveNbaLine(rows, game) {
  const {spread = null,total = null} = game.odds?.taiwan ?? {};
  if (game.status !== 'final' || !game.score || (spread === null && total === null)) return;
  const index = rows.findIndex(row => sameFixture(row,game,row.awayId,row.homeId));
  const [awayGoals,homeGoals] = game.score;
  const row = {id:rows[index]?.id ?? game.id, league:'nba', start:game.start, awayId:game.away.key,
    homeId:game.home.key, awayGoals, homeGoals, spread, total};
  if (index === -1) rows.push(row);
  else rows[index] = row;
}

export function nbaRates(game, international, excluded, fixtures) {
  if (![game.away.key,game.home.key].every(isKnownNbaTeam)) return undefined;
  const settled = margins => {
    const samples = margins.filter(margin => margin !== 0);
    return { samples:samples.length, percent:samples.length ?
      Math.round(100 * samples.filter(margin => margin > 0).length / samples.length) : null };
  };
  return {international:[game.away.key,game.home.key].map(team => {
    const samples = international.filter(row => Date.parse(row.start) < Date.parse(game.start) &&
      [row.away,row.home].includes(team) && [row.away,row.home].every(isKnownNbaTeam) &&
      row.away !== row.home && finalScore(row.score) && !excludedGame(row,excluded,fixtures));
    const margins = (field,margin) => samples.flatMap(row => {
      const line = row.international?.close?.[field] ?? row.international?.open?.[field];
      return Number.isFinite(line) ? [margin(row,line)] : [];
    });
    return {
      spread:settled(margins('spread',(row,line) => (row.score[1] - row.score[0] + line) * (row.home === team ? 1 : -1))),
      total:settled(margins('total',(row,line) => row.score[0] + row.score[1] - line)),
    };
  })};
}
