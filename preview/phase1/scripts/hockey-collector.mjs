import { day, espnSite, espnStats, nflScoreboardDates, shift } from './sports.mjs';
import { boxGoalies, compareScores, espnHockey, gameKey, hockeyInjuries, hockeyRest, hockeyTeamStats,
  internationalHockey, leagueHockey, nhlLineupArticle, nhlProjectedLineup, projectedGoalies, projectedGoalieStats,
  same, scoreBackup, scoreDetails, teamKey, teamName, teamRecords } from './hockey.mjs';
import { hockeyLotteryMarket, loadHockeyLottery } from './hockey-lottery.mjs';
import { backfillRegulationGoals, collectSeasonHistory, hockeyForm, hockeyMarketPregame, regulationGoals } from './hockey-history.mjs';

const sports = espnSite + '/hockey/nhl/';
const nhl = 'https://api-web.nhle.com/v1/';
const scores = 'https://webws.365scores.com/web/';
const pin = 'https://guest.api.arcadia.pinnacle.com/0.1/leagues/1456/';
const index = rows => new Map(rows.map(row => [gameKey(row),row]));
const shape = (key,parse) => payload => {
  if (!Array.isArray(payload?.[key])) throw new Error('找不到冰球資料欄位 ' + key);
  const rows = parse(payload);
  if (payload[key].length && !rows.length) throw new Error('冰球賽事無法對照隊伍或日期');
  return rows;
};
const checkSchedule = payload => ({
  games:shape('gameWeek',leagueHockey)(payload),
  dates:payload.gameWeek.map(row => row.date),
  seasonStart:payload.regularSeasonStartDate
});
const keyed = (payload,id,key) => payload?.[key] && Number(payload.id) === id ? payload : null;
const list = value => {
  if (!Array.isArray(value)) throw new Error('冰球盤口格式無效');
  return value;
};
const dateKey = (start,teams) => [day(start),...teams].join('/');
const goalieWindow = 3*60*60_000;

export function verifyHockey(value) {
  if (value?.schema !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(value.date) ||
      value.tomorrow !== shift(value.date,1) || !Number.isFinite(Date.parse(value.updatedAt)) ||
      !Array.isArray(value.games)) throw new Error('冰球快照格式無效');
  const ids = new Set();
  for (const game of value.games) {
    if (!/^nhl-\d+$/.test(game.id) || ids.has(game.id) || game.sport !== 'hockey' ||
        !Number.isFinite(Date.parse(game.start)) || ![value.date,value.tomorrow].includes(day(game.start)) ||
        !teamName(game.away?.key).name || !teamName(game.home?.key).name || game.away.key === game.home.key ||
        !game.hockey || game.score !== null && (game.score?.length !== 2 ||
          !game.score.every(n => Number.isInteger(n) && n >= 0) || !['live','final'].includes(game.status))) {
      throw new Error('冰球快照賽事欄位有誤或重複');
    }
    ids.add(game.id);
  }
}

export async function collectHockey({date,stamp,request,dataDir,previous,history,captureFile,projections}) {
  const tomorrow = shift(date,1), dates = [date,tomorrow];
  const easternDates = nflScoreboardDates(date,tomorrow);
  const firstEastern = easternDates[0];
  const espnSchedule = (item,dates,attempts) => Promise.all(dates.map(date =>
    request('hockey.' + item + '.' + date,'ESPN',sports + 'scoreboard?dates=' + date.replaceAll('-',''),
      JSON.parse,shape('events',espnHockey),undefined,attempts)));
  const scoresDate = value => value.split('-').reverse().join('/');
  const [primary,backup,official,espnRecords,nhlRecords,lottery] = await Promise.all([
    espnSchedule('schedule',easternDates,2),
    request('hockey.scores','365Scores',scores + 'games/?appTypeId=5&langId=1&timezoneName=Asia%2FTaipei&userCountryId=26&competitions=366&startDate=' + scoresDate(date) + '&endDate=' + scoresDate(tomorrow),
      JSON.parse,shape('games',scoreBackup)),
    request('hockey.check.schedule','NHL',nhl + 'schedule/' + firstEastern,JSON.parse,checkSchedule),
    request('hockey.standings','ESPN',espnStats + '/hockey/nhl/standings',JSON.parse,shape('children',value => value.children)),
    request('hockey.check.standings','NHL',nhl + 'standings/now',JSON.parse,shape('standings',value => value.standings)),
    loadHockeyLottery(dataDir,dates,Date.parse(stamp),captureFile),
  ]);
  const primaryGames = primary.flatMap(row => row.data ?? []);
  if (primary.some(row => row.data === null) && backup.data === null) return null;
  const primaryIndex = index(primaryGames), backupIndex = index(backup.data ?? []);
  const officialGames = official.data?.games ?? [];
  const officialIndex = index(officialGames);
  const primaryDates = new Set(primaryGames.map(game => dateKey(game.start,game.teams)));
  const backupOnly = [...backupIndex].filter(([,game]) =>
    !primaryDates.has(dateKey(game.start,game.teams))).map(([key]) => key);
  const target = new Set([...primaryIndex.keys(),...backupOnly].filter(key =>
    dates.includes(day((primaryIndex.get(key) ?? backupIndex.get(key)).start))));
  const previousGames = previous?.games ?? [];
  // 來源回空清單時先核對既有賽事。已延期／取消者仍由有效賽程的狀態覆蓋。
  if (primary.some(row => row.data === null) && previousGames.some(game =>
    dates.includes(day(game.start)) && !target.has(gameKey({start:game.start,teams:[game.away.key,game.home.key]})) &&
    ![...target].some(key => {
      const current = primaryIndex.get(key) ?? backupIndex.get(key);
      return day(current.start) === day(game.start) && same(current.teams,[game.away.key,game.home.key]);
    }))) return null;

  const matches = [...target].map(key => primaryIndex.get(key) ?? backupIndex.get(key));
  const upcoming = matches.some(game => game.status === 'scheduled' && Date.parse(game.start) > Date.parse(stamp));
  const closeToStart = game => game.status === 'scheduled' && Date.parse(game.start) > Date.parse(stamp) &&
    Date.parse(game.start)-Date.parse(stamp) <= goalieWindow && game.probables?.some(Boolean);
  const lineupSeason = matches.filter(closeToStart).map(game => officialIndex.get(gameKey(game)))
    .find(game => game?.stage === 2 && game.status === 'scheduled' && /^\d{8}$/.test(game.season))?.season;
  const seasonId = String(lineupSeason);
  const lineupArticle = !projections && lineupSeason ? request('hockey.lineups','NHL',
    'https://www.nhl.com/news/nhl-lineup-projections-' + seasonId.slice(0,4) + '-' + seasonId.slice(-2) + '-season',
    nhlLineupArticle,value => value,undefined,1) : Promise.resolve(null);
  const [injuries,pinMatches,pinMarkets] = upcoming ? await Promise.all([
    request('hockey.injuries','ESPN',sports + 'injuries',JSON.parse,shape('injuries',value => value.injuries)),
    request('hockey.odds.matchups','Pinnacle',pin + 'matchups',JSON.parse,list,undefined,1),
    request('hockey.odds.markets','Pinnacle',pin + 'markets/straight',JSON.parse,list,undefined,1),
  ]) : [];
  const records = teamRecords({children:espnRecords.data},{standings:nhlRecords.data});
  const table = [...records.values()].flatMap(({table}) => table ? [table] : []);
  const leagueStandings = table.length ? {value:table,updatedAt:stamp} :
    espnRecords.data && nhlRecords.data ? null : previous?.standings ?? null;
  const seasonStart = official.data?.seasonStart;
  const season = /^\d{4}-\d\d-\d\d$/.test(seasonStart ?? '') && seasonStart <= firstEastern &&
    seasonStart >= shift(firstEastern,-365) ? collectSeasonHistory({
      seasonStart,firstEastern,previous:history,primaryGames,officialGames,
      loadEspn:dates => espnSchedule('history',dates,1),
      loadOfficial:date => request('hockey.check.history.' + date,'NHL',nhl + 'schedule/' + date,
        JSON.parse,checkSchedule,undefined,1)
    }) : Promise.resolve(history);
  const previousById = new Map(previousGames.map(game => [game.id,game]));
  const oldByTeams = Map.groupBy(previousGames,game => dateKey(game.start,[game.away.key,game.home.key]));
  const missing = new Set();

  const rows = await Promise.all([...target].map(async key => {
    const main = primaryIndex.get(key), second = backupIndex.get(key), check = officialIndex.get(key);
    const game = main ?? second;
    const {start,teams} = game;
    const [saved] = (oldByTeams.get(dateKey(start,teams)) ?? []).filter(row => row.start === start);
    const id = saved?.id ?? 'nhl-' + (check?.id ?? main?.id ?? second.id);
    const old = saved ?? previousById.get(id);
    const status = !main?.score && second?.score && ['live','scheduled'].includes(game.status) ? second.status : game.status;
    // 只比較同階段的比分，避免一邊先到終場就把已有的終場比分清掉。
    const statusScore = row => row?.status === status ? row : null;
    let {score,check:scoreCheck} = compareScores(statusScore(main),statusScore(second));
    if (status === 'final' && score && check?.status === 'final' && !same(score,check.score)) {
      score = null;
      scoreCheck = 'conflict';
    }
    const officialAgreement = status === 'final' && score && same(score,check?.score);
    const sameFinal = status === 'final' && old?.status === 'final' && score && same(score,old.score);
    const oldDetails = sameFinal ? old.hockey : null;
    let parts = oldDetails?.score ?? null;
    let goalie = oldDetails?.goalie ?? [];
    let stats = oldDetails?.stats ?? {};
    let detailsChecked = oldDetails?.detailsChecked === true;
    if (officialAgreement && main?.status === 'final' && !detailsChecked) {
      const [summary,rail,box] = await Promise.all([
        request('hockey.summary.' + id,'ESPN',sports + 'summary?event=' + main.id,JSON.parse,
          value => value?.header?.id === main.id && value?.boxscore ? value : null),
        request('hockey.check.periods.' + id,'NHL',nhl + 'gamecenter/' + check.id + '/right-rail',JSON.parse,
          value => value?.linescore ? value : null),
        request('hockey.check.goalies.' + id,'NHL',nhl + 'gamecenter/' + check.id + '/boxscore',JSON.parse,
          value => keyed(value,check.id,'playerByGameStats')),
      ]);
      if (rail.data) parts = scoreDetails(main,check,rail.data,score);
      if (summary.data && rail.data) stats = hockeyTeamStats(main,summary.data,rail.data);
      if (summary.data && box.data) goalie = boxGoalies(main,summary.data,box.data,missing);
      detailsChecked = Boolean(summary.data && rail.data && box.data);
    }

    const pregame = status === 'scheduled' && Date.parse(start) > Date.parse(stamp);
    const alternate = pregame && main && second && injuries?.data ?
      (await request('hockey.check.injuries.' + id,'365Scores',scores + 'game/?langId=1&gameId=' + second.id,
        JSON.parse,value => value?.game?.competitionId === 366 && value.game.id === second.id ? value.game : null,undefined,1)).data : null;
    const injury = pregame && main ? hockeyInjuries(main,{injuries:injuries?.data},alternate,missing) : [];
    if (pregame && main) {
      const lineup = closeToStart(main) && check?.season === lineupSeason && check?.stage === 2 && check.status === 'scheduled' ?
        nhlProjectedLineup((await lineupArticle)?.data,check,stamp) : null;
      goalie = projectedGoalies(main,projections ?? (lineup ? [lineup] : []),missing);
      if (lineup && goalie.some(Boolean)) {
        const [summary,landing] = await Promise.all([
          request('hockey.pregame.summary.' + id,'ESPN',sports + 'summary?event=' + main.id,JSON.parse,
            value => value?.header?.id === main.id ? value : null,undefined,1),
          request('hockey.pregame.goalies.' + id,'NHL',nhl + 'gamecenter/' + check.id + '/landing',JSON.parse,
            value => keyed(value,check.id,'matchup'),undefined,1),
        ]);
        const seasonStats = projectedGoalieStats(main,check,summary.data,landing.data);
        goalie = goalie.map((row,i) => row && seasonStats[i] ? {...row,season:seasonStats[i]} : row);
      }
    }
    const standings = teams.map((team,i) => {
      const record = records.get(team);
      if (!record) return espnRecords.data && nhlRecords.data ? null : old?.hockey?.standings?.[i] ?? null;
      const {table,...form} = record;
      return form;
    });
    const taiwan = hockeyLotteryMarket(lottery,{...game,status},'nhl',teamKey);
    const international = !pregame ? {} : pinMatches?.data && pinMarkets?.data ?
      internationalHockey(game,pinMatches.data,pinMarkets.data,pinMarkets.provenance.updatedAt) :
      old?.hockey?.international ?? {};
    const row = {id,start,status,sport:'hockey',away:teamName(teams[0]),home:teamName(teams[1]),score,
      hockey:{score:parts,goalie,standings,injury,stats,taiwan,international,updatedAt:stamp,
        ...(detailsChecked ? {detailsChecked} : {})}};
    return {row,check:{id,start,teams,status,score,scoreCheck,espnScore:main?.score ?? null,
      secondScore:second?.score ?? null,officialScore:check?.score ?? null,regulation:parts?.regulation ?? null,
      schedule:[main && 'ESPN',second && '365Scores',check && 'NHL'].filter(Boolean)}};
  }));
  const seasonHistory = await backfillRegulationGoals(await season,async game =>
    (await request('hockey.history.goals.' + game.id,'NHL',nhl + 'gamecenter/' + game.id + '/landing',
      JSON.parse,value => regulationGoals(value,game),undefined,1)).data);
  const archive = seasonHistory?.games ?? [];
  const regularSeason = archive.filter(game => game.stage === 2);
  const playable = new Set(['scheduled','live','final']);
  const restSchedule = officialGames.filter(game => {
    const espn = primaryIndex.get(gameKey(game));
    return espn?.stage === game.stage && playable.has(game.status) && playable.has(espn?.status);
  });
  const restGames = [...archive,...restSchedule].sort((a,b) => a.start.localeCompare(b.start));
  const stored = new Map(archive.map(row => [row.id,row]));
  for (const {row,check} of rows) {
    const verified = stored.get(officialIndex.get(gameKey(check))?.id);
    if (verified && row.status === 'final' && same(row.score,verified.score) && Object.keys(row.hockey.stats).length) {
      const {shots,penaltyMinutes,powerPlay,faceoffs} = row.hockey.stats;
      verified.stats = {...(shots ? {shots} : {}),...(penaltyMinutes ? {penaltyMinutes} : {}),
        ...(powerPlay ? {powerPlayGoals:powerPlay.map(value => Number(value.split('/')[0]))} : {}),
        ...(faceoffs ? {faceoffs} : {})};
    }
  }
  for (const {row,check} of rows) {
    const current = officialIndex.get(gameKey(check));
    const saved = previousById.get(row.id);
    row.hockey.rest = check.teams.map((team,i) => {
      const last = current && restGames.findLast(other => other.stage === current.stage &&
        other.start < current.start && other.teams.includes(team));
      return current ? hockeyRest(current,last) : saved?.hockey?.rest?.[i] ?? null;
    });
    Object.assign(row.hockey,hockeyForm(regularSeason,check),{formScope:'regularSeason'});
    const marketForm = hockeyMarketPregame(seasonHistory,check,stamp,row.hockey.taiwan,saved?.hockey?.marketForm);
    if (marketForm) row.hockey.marketForm = marketForm;
  }
  rows.sort((a,b) => a.row.start.localeCompare(b.row.start) || a.row.id.localeCompare(b.row.id));
  const snapshot = {schema:1,date,tomorrow,updatedAt:stamp,games:rows.map(({row}) => row),
    ...(leagueStandings ? {standings:leagueStandings} : {})};
  verifyHockey(snapshot);
  return {snapshot,history:seasonHistory,audit:{date,tomorrow,asOf:stamp,checks:rows.map(({check}) => check),
    untranslated:[...missing].sort()}};

}
