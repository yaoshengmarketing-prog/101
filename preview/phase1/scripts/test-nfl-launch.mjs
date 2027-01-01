import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import live from '../assets/live.js';
import format from '../assets/format.js';
import names from '../data/team-names.json' with { type:'json' };
import taiwanHistory from './fixtures/nfl/taiwan-history-20261207.json' with { type:'json' };
import { build, verify } from './build-phase1.mjs';
import { buildNfl, nflRatesFromGames } from './build-cover-rates.mjs';
import { ledgerExcludedFixtures, loadLedgerExclusions } from './cover-ledger.mjs';
import { cbsInjuries, day, espnGames, espnStandings, leagues, nflFinal365, nflRest, nflScoreCheck, nflScoreboardDates,
  nflStandings365, nflSummary, nflTeam, nflTeamSchedule, scoreboard } from './sports.mjs';
import { nflInternationalHistory, nflTaiwanOdds } from './odds.mjs';
import { browserAvailable } from './nba-post-card-html.mjs';

const league = leagues.find(row => row.id === 'nfl');
const fixture = async name => JSON.parse(await readFile(new URL('./fixtures/nfl/' + name + '.json',import.meta.url),'utf8'));
const boards = new Map(await Promise.all(['20261011_tie','20261129','20261203','20261206','20261207'].map(async date =>
  [date,await fixture('espn_' + date)])));
const inputs = Object.fromEntries(await Promise.all(['espn_st','s365_st','s365_kc','s365_game','sum','sum_up',
  'espn_sched_kc','espn_sched_wsh','pin_l','pin_m','core_odds'].map(async name => [name,await fixture(name)])));
const game = (date,index = 0) => espnGames(boards.get(date),league)[index];
const complete = game('20261203');
const overtime = game('20261129');
const tie = game('20261011_tie');
const upcoming = game('20261206');
const readJson = async file => JSON.parse(await readFile(file,'utf8'));
const saveJson = (file,data) => writeFile(file,JSON.stringify(data));
const fourQuarters = [[0,0],[9,7],[0,3],[8,0]];
const realScore = () => ({ ...complete, scoreCheck:'verified',
  odds:{taiwan:{spread:2.5,total:42.5,moneyline:{away:1.8,home:2},open:{spread:2.5}}} });

test('32 隊的對照欄位和短隊名各自唯一，華盛頓隊跨來源維持同一隊', () => {
  assert.equal(Object.keys(names.nfl).length,32);
  for (const key of ['taiwan','short','espnId','english','scores365']) {
    const values = Object.values(names.nfl).map(row => row[key]);
    assert.ok(values.every(Boolean));
    assert.equal(new Set(values).size,32);
  }
  assert.deepEqual(nflTeam('WAS'),nflTeam('WSH','28'));
  const standings = espnStandings(inputs.espn_st,league);
  const secondary = nflStandings365(inputs.s365_st);
  assert.equal(standings.length,32);
  for (const row of secondary) {
    const espn = standings.find(item => item.team.key === row.team.key);
    for (const key of ['wins','losses','ties','pointsFor','pointsAgainst']) assert.equal(row[key],espn[key],row.team.key);
  }
  const wsh = standings.find(row => row.team.key === 'WSH');
  assert.deepEqual([wsh.overall,wsh.home,wsh.away,wsh.division,wsh.conference,wsh.streak],
    ['5-5-1','3-2-1','2-3','2-2-1','4-4-1','W3']);
});

test('台北兩天涵蓋三個美東日期，13 場運彩編號全數對上，季後賽排除', () => {
  assert.deepEqual(nflScoreboardDates('2026-12-07','2026-12-08'),['2026-12-06','2026-12-07','2026-12-08']);
  const games = ['20261206','20261207'].flatMap(date => espnGames(boards.get(date),league));
  assert.deepEqual(games.map(row => day(row.start)),[...Array(12).fill('2026-12-07'),'2026-12-08']);
  assert.deepEqual(games.map(row => nflTaiwanOdds(taiwanHistory.games,row)?.code).sort(),
    ['800',...Array.from({length:12},(_,i) => String(802+i))]);
  assert.deepEqual(upcoming.weather,{indoor:true});
  assert.equal(nflTaiwanOdds(taiwanHistory.games,games.find(row => row.away.key === 'MIA')).moneyline,null);
  const outOfScope = structuredClone(boards.get('20261206'));
  outOfScope.events[0].season.type = 3;
  assert.equal(espnGames(outOfScope,league).length,11);
  assert.equal(live.parse(outOfScope,'nfl').size,11);
});

test('真實完場、延長、和局與 365 終場和各節核對', () => {
  assert.deepEqual(complete.score,[17,10]);
  assert.deepEqual(complete.nflPeriods,{quarters:fourQuarters,overtime:null});
  assert.deepEqual(overtime.score,[23,26]);
  assert.deepEqual(overtime.nflPeriods.overtime,[0,3]);
  assert.deepEqual(tie.score,[27,27]);
  assert.deepEqual(tie.nflPeriods.overtime,[0,0]);
  assert.equal(live.nflFinalLabel(complete.score,complete.nflPeriods),'終場');
  assert.equal(live.nflFinalLabel(overtime.score,overtime.nflPeriods),'終場（延長）');
  assert.equal(live.nflFinalLabel(tie.score,tie.nflPeriods),'終場（和局）');
  const second = nflFinal365(inputs.s365_kc,complete);
  assert.equal(nflScoreCheck(complete,second,inputs.s365_game),'verified');
  assert.equal(nflScoreCheck(complete,second,null),'pending');
  assert.equal(nflScoreCheck(complete,{ ...second,score:[17,11] },null),'conflict');
  const badStages = structuredClone(inputs.s365_game);
  badStages.game.stages[0].awayCompetitorScore++;
  assert.equal(nflScoreCheck(complete,second,badStages),'conflict');
  assert.equal(nflFinal365({games:[]},complete),null);
});

test('NFL 提示強弱、節次、時鐘、持球與得分修正', () => {
  assert.ok(live.allowed(scoreboard(league,'2026-12-06')));
  const classify = (before,score,period = 1,clock = '05:10') => {
    const next = {score,period,clock};
    const result = live.classify('nfl',{score:before},next);
    return [result.level,live.changeReason(result,next,['客隊','主隊'])];
  };
  assert.deepEqual(classify([7,0],[13,0]),['strong','達陣']);
  assert.deepEqual(classify([7,0],[10,0]),['soft','射門得分']);
  assert.deepEqual(classify([7,7],[8,7]),['soft','加分']);
  assert.equal(classify([7,7],[7,9])[0],'soft');
  assert.deepEqual(classify([17,15],[17,18]),['strong','反超！主隊領先 1 分']);
  assert.deepEqual(classify([20,20],[23,20],4,'1:52'),['strong','第4節 01:52｜分差 3 分']);
  assert.deepEqual(classify([20,20],[20,22],5,'0:45'),['strong','延長 00:45｜分差 2 分']);
  assert.equal(classify([20,20],[23,20],4,'2:01')[0],'soft');
  assert.equal(classify([20,12],[23,12],4,'0:45')[0],'soft');
  assert.deepEqual(classify([27,27],[27,26]),['strong','比分已修正']);
  for (const [period,clock,name,label] of [
    [3,'5:12','STATUS_IN_PROGRESS','第3節 剩 05:12'],[2,'0:00','STATUS_HALFTIME','中場休息'],
    [1,'0:00','STATUS_END_PERIOD','第1節結束'],[5,'8:40','STATUS_IN_PROGRESS','延長 剩 08:40'],
    [2,'6:00','STATUS_DELAYED','暫停'],
  ]) assert.equal(live.detail('nfl',{period,displayClock:clock,type:{name}}),label);
  assert.equal(live.nflStatus({name:'STATUS_ABANDONED',state:'post'}),'abandoned');
  const board = structuredClone(boards.get('20261206'));
  const competition = board.events[0].competitions[0];
  competition.status = {type:{name:'STATUS_IN_PROGRESS',state:'in'},period:1,displayClock:'2:20'};
  competition.situation = {possession:upcoming.away.id,downDistanceText:'3rd & 4',isRedZone:true};
  const data = live.parse(board,'nfl').get(upcoming.id);
  assert.deepEqual(data.source.situation,{possession:0,down:3,redZone:true});
  assert.deepEqual(live.nflSituation({},[]),{possession:null,down:null,redZone:false});
  const address = scoreboard(league,'2026-12-03');
  assert.deepEqual(live.snapshotTargets([{...complete,provenance:{url:address}}]),[]);
  const snapshot = live.parse(boards.get('20261203'),'nfl').get(complete.id);
  assert.equal(live.effective(realScore(),live.overlay(complete,snapshot)).scoreCheck,'verified');
  snapshot.score = [18,10];
  assert.equal(live.effective(realScore(),live.overlay(complete,snapshot)).scoreCheck,'pending');
});

test('只用國際盤結算，正負、走盤、和局、延長及三選不讓分', () => {
  const gb = game('20261206',4);
  const wager = score => ({ ...gb,status:'final',score,scoreCheck:'verified',odds:{taiwan:{spread:1},international:{spread:5.5}} });
  assert.match(format.marketLines(wager([27,20]))[1],/綠灣包裝工 -5\.5（綠灣包裝工過盤）/);
  assert.match(format.marketLines(wager([24,21]))[1],/綠灣包裝工 -5\.5（紐奧良聖徒過盤）/);
  assert.match(format.marketLines(realScore())[0],/[^|]* -2\.5｜大小 42\.5/);
  assert.doesNotMatch(format.marketLines(realScore())[0],/過盤|開小/);
  const ot = { ...overtime,scoreCheck:'verified',
    odds:{international:{spread:-3,total:49,markets:{awayTotal:{total:22.5},homeTotal:{total:24.5}}}} };
  const result = format.marketDetails(ot)[1];
  assert.equal(result.spread.result,'（走盤）');
  assert.equal(result.total.line,'49.0');
  assert.equal(result.total.result,'走');
  assert.deepEqual(format.nflExtraMarkets(ot).slice(2).map(group => group.rows[0].rows[1][0].outcome),['開大','開大']);
  const even = { ...tie,scoreCheck:'verified',odds:{international:{moneyline:{away:1.2,home:2.1}}} };
  assert.equal(format.marketDetails(even)[1].moneylineResult,'和局');

  const extra = realScore();
  extra.odds.taiwan.markets = [{code:'235',options:[{side:'away',price:2},{side:'home',price:2},{side:'draw',price:4}]},
    {code:'68',line:16,options:[{side:'over',price:2},{side:'under',price:2}]}];
  extra.odds.international = { spread:8, total:25, markets:{half:{spread:3,total:17}} };
  const [half,first] = format.nflExtraMarkets(extra);
  assert.equal(half.rows[1].rows[0][0].outcome,undefined);
  assert.equal(half.rows[1].rows[1][0].outcome,'開小');
  assert.equal(first.rows[2].rows[0][0].outcome,undefined);
  assert.equal(first.rows[2].rows[0][0].prices.draw,4);
  assert.equal(first.rows[2].rows[1].length,0);
  assert.match(format.marketLines({ ...extra,status:'live' })[1],/目前[^（]*過盤.*目前 27 分/);
  // 進行到第3節時，上半場與第1節已結算（進行中比分尚未核對也照樣結算），不寫「目前」；讓分結果以客隊／主隊標示誰過盤。
  const third = { ...extra,status:'live',scoreCheck:undefined,nflPeriod:3,nflPeriods:{quarters:[[0,0],[9,7],[0,3]],overtime:null},score:[9,10] };
  const [halfLive,firstLive,awayLive] = format.nflExtraMarkets(third);
  assert.equal(halfLive.rows[0].rows[1][0].outcome,'主隊過盤');
  assert.equal(halfLive.rows[1].rows[1][0].outcome,'開小');
  assert.equal(firstLive.rows[2].rows[0][0].outcome,undefined);
  assert.doesNotMatch(JSON.stringify([halfLive,firstLive]),/目前/);
  assert.equal(format.nflExtraMarkets({ ...third,nflPeriod:2 })[0].rows[1].rows[1][0].outcome,'目前 16 分');
  for (const scoreCheck of ['pending','conflict',undefined]) {
    assert.match(format.marketLines({ ...extra,scoreCheck })[0],/比分待確認/);
    assert.doesNotMatch(format.marketLines({ ...extra,scoreCheck })[0],/過盤|開小|勝/);
    assert.equal(format.nflExtraMarkets({ ...extra,scoreCheck })[1].rows[2].rows[0][0].outcome,undefined);
  }
});

test('賽前、賽後與休息資料按客主隊配對，QB 排第一、長期傷兵獨立', () => {
  const input = structuredClone(inputs.sum_up);
  const away = input.injuries.find(row => row.team.id === upcoming.away.id);
  away.injuries.push({status:'Injured Reserve',athlete:{displayName:'Quarterback Sample',position:{abbreviation:'QB'}}});
  const detail = nflSummary(input,upcoming);
  assert.equal(detail.injuries[0][0].status,'長期傷兵名單');
  assert.equal(detail.injuries[0][0].position,'QB');
  assert.equal(detail.injuries[0].filter(row => row.status === '缺陣').length,2);
  assert.equal(detail.recent[1].length,5);
  assert.equal(detail.recent[1][0].date > detail.recent[1][4].date,true);
  const kc = nflTeamSchedule(inputs.espn_sched_kc,complete.away);
  assert.deepEqual(nflRest(complete.start,kc),{days:6,shortWeek:false});
  assert.deepEqual(nflRest('2026-12-08T01:00Z',kc),{days:3,shortWeek:true});
  assert.equal(nflTeamSchedule(inputs.espn_sched_wsh,tie.home).find(row => row.id === tie.id)?.overtime,true);
  const summary = nflSummary(inputs.sum,complete);
  assert.equal(summary.stats[0].totalYards,'399');
  assert.equal(summary.stats[1].totalYards,'238');
  assert.equal(summary.scoring[0].label,'射門得分');
  const cbs = `<h4 class="TableBase-title"><a href="/nfl/teams/WAS/washington-commanders/">Washington</a></h4><table>
    <tr class="TableBase-bodyTr"><td class="CellPlayerName--long"><span><a>Example QB</a></span></td>
    <td>QB</td><td>Shoulder</td><td>Questionable</td></tr></table>`;
  assert.deepEqual(cbsInjuries(cbs,'nfl').WSH,[{name:'Example QB',status:'出賽未定',position:'QB',bodyPart:'肩部'}]);
});

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(),'nfl-launch-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  await mkdir(join(dir,'odds-history'));
  await copyFile(new URL('./fixtures/nfl/taiwan-history-20261207.json',import.meta.url),join(dir,'odds-history','nfl-2026.json'));
  return dir;
}

test('主產生器整合真實賽程、平博備援與凍結、365 核對，兩條平博路徑都不帶金鑰', async t => {
  const dataDir = await workspace(t);
  const found = [];
  const historical = structuredClone(boards.get('20261206').events[0]);
  historical.id = '101';
  historical.date = '2026-11-29T18:00Z';
  const competition = historical.competitions[0];
  competition.status = {type:{name:'STATUS_FINAL'},period:4};
  const [visitor,host] = ['away','home'].map(side => competition.competitors.find(row => row.homeAway === side));
  visitor.score = '7';
  host.score = '3';
  const historicalSummary = {header:{id:historical.id,season:{type:2},competitions:[competition]},scoringPlays:[
    {team:visitor.team,scoringType:{name:'touchdown'},awayScore:7,homeScore:0},
    {team:host.team,scoringType:{name:'field-goal'},awayScore:7,homeScore:3},
  ]};
  let preferBackup = true, playing = false, pinTotal = 54, primaryStandings = true, weekAvailable = true, touchdownRequests = 0;
  const fetcher = async (address,options) => {
    const url = new URL(address), {pathname} = url;
    const value = url.searchParams.get('dates');
    const week = Number(url.searchParams.get('week'));
    if (value && pathname.includes('/football/nfl/')) {
      if (week) return weekAvailable ? Response.json({season:{year:2026,type:2},week:{number:week},
        events:week === 12 ? [historical] : []}) : new Response(null,{status:503});
      const board = structuredClone(boards.get(value) ?? {events:[]});
      if (playing && value === '20261206') {
        const match = board.events.find(row => row.id === upcoming.id);
        match.competitions[0].status = {type:{state:'in',name:'STATUS_IN_PROGRESS'},period:1,displayClock:'8:14'};
      }
      return Response.json(board);
    }
    if (value && pathname.endsWith('/scoreboard')) return Response.json({events:[]});
    if (url.hostname === 'guest.api.arcadia.pinnacle.com') {
      found.push(pathname);
      assert.equal(url.search,'');
      assert.equal(options.method ?? 'GET','GET');
      assert.deepEqual([...new Headers(options.headers).keys()].sort(),['accept','user-agent']);
      if (preferBackup && pathname.includes('/leagues/')) return new Response(null,{status:401});
      const matchups = [...inputs.pin_l,{...inputs.pin_l[0],id:1234,league:{id:880}}];
      const markets = structuredClone(inputs.pin_m);
      for (const row of markets.filter(row => row.matchupId === inputs.pin_l[0].id && row.type === 'total' && row.period === 0)) {
        for (const price of row.prices) price.points = pinTotal;
      }
      return Response.json(pathname.endsWith('matchups') ? matchups : markets);
    }
    if (pathname.endsWith('/football/nfl/standings')) return primaryStandings ? Response.json(inputs.espn_st) : new Response(null,{status:503});
    if (pathname === '/web/standings/') return Response.json(inputs.s365_st);
    if (pathname.endsWith('/allscores/')) return Response.json(inputs.s365_kc);
    if (pathname.endsWith('/web/game/')) return Response.json(inputs.s365_game);
    if (pathname.endsWith('/football/nfl/summary')) {
      const id = url.searchParams.get('event');
      if (id === historical.id) {
        touchdownRequests++;
        return Response.json(historicalSummary);
      }
      const summary = ({401873098:inputs.sum_up,401873096:inputs.sum})[id];
      if (summary) return Response.json(summary);
    }
    if (pathname.endsWith('/teams/28/schedule')) return Response.json(inputs.espn_sched_wsh);
    return new Response(null,{status:404});
  };
  const run = now => build({dataDir,fetcher,interval:0,now:new Date(now)});
  const before = await run('2026-12-06T17:10:00Z');
  const games = before.today.leagues.find(row => row.id === 'nfl').games;
  assert.equal(games.length,13);
  const det = games.find(row => row.id === upcoming.id);
  assert.equal(det.odds.taiwan.code,'804');
  assert.equal(det.odds.taiwan.open.spread,5.5);
  assert.equal(det.odds.international.spread,6.5);
  assert.equal(det.odds.international.total,54);
  assert.equal(det.odds.international.markets.half.total,26.5);
  assert.equal(det.odds.international.markets.first.total,10);
  assert.equal(det.odds.international.markets.awayTotal.total,28.5);
  assert.equal(det.pregame.sides[0].recent.length,5);
  assert.deepEqual(det.pregame.sides.map(side => side.touchdowns),[[[1,0]],[[0,1]]]);
  assert.deepEqual(await readJson(join(dataDir,'nfl-touchdowns.json')),{'101':{score:[7,3],touchdowns:[1,0]}});
  assert.equal(games.find(row => row.away.key === 'SF').odds.international.spread,undefined);
  assert.equal(games.find(row => row.away.key === 'SF').odds.international.markets.first.total,9.5);
  assert.equal(games.find(row => row.away.key === 'WSH').pregame.sides[0].record.overall,'5-5-1');
  assert.deepEqual(found.sort(),['/0.1/leagues/889/markets/straight','/0.1/leagues/889/matchups',
    '/0.1/sports/15/markets/straight','/0.1/sports/15/matchups']);
  assert.equal((await readJson(join(dataDir,'odds-history',nflInternationalHistory(2026)))).games.length,3);
  await verify(dataDir);

  found.length = 0;
  preferBackup = false;
  pinTotal = 55;
  await run('2026-12-06T17:50:00Z');
  assert.equal(touchdownRequests,1);
  assert.deepEqual(found.sort(),['/0.1/leagues/889/markets/straight','/0.1/leagues/889/matchups']);

  weekAvailable = false;
  const failedWeek = await run('2026-12-06T17:55:00Z');
  assert.deepEqual(failedWeek.today.leagues.find(row => row.id === 'nfl').games.find(row => row.id === upcoming.id)
    .pregame.sides.map(side => side.touchdowns),det.pregame.sides.map(side => side.touchdowns));

  playing = true;
  pinTotal = 58;
  primaryStandings = false;
  const inPlay = await run('2026-12-06T18:05:00Z');
  const current = inPlay.today.leagues.find(row => row.id === 'nfl');
  const liveGame = current.games.find(row => row.id === upcoming.id);
  assert.equal(liveGame.odds.international.total,55);
  assert.equal(liveGame.pregame.locked,true);
  assert.equal(liveGame.pregame.sides[0].recent.length,5);
  assert.deepEqual(liveGame.pregame.sides.map(side => side.touchdowns),det.pregame.sides.map(side => side.touchdowns));
  assert.equal(current.standings.value.length,32);

  const completed = await run('2026-12-04T06:00:00Z');
  const final = completed.today.leagues.find(row => row.id === 'nfl').games.find(row => row.id === complete.id);
  assert.equal(final.scoreCheck,'verified');
  assert.equal(final.nflScoring.length,6);
  assert.equal(final.odds.international,undefined);
  assert.equal(final.odds.taiwan,undefined);
  assert.ok(final.pregame.sides === null || final.pregame.sides.every(side => !Object.hasOwn(side,'touchdowns')));
});

test('本季過盤率逐筆記來源，只有 12/07 前可補 DraftKings，勝負合計達共用門檻（10 場）才顯示百分比', async t => {
  const dataDir = await workspace(t);
  const target = join(dataDir,'cover-rates');
  await mkdir(target);
  const requested = [];
  const afterLaunch = structuredClone(boards.get('20261206').events[0]);
  afterLaunch.competitions[0].status = boards.get('20261203').events[0].competitions[0].status;
  const visitors = afterLaunch.competitions[0].competitors;
  for (const [i,side] of ['away','home'].entries()) {
    const row = visitors.find(row => row.homeAway === side);
    row.score = String(complete.score[i]);
    row.linescores = fourQuarters.map(([away,home],period) => ({period:period+1,value:side === 'away' ? away : home}));
  }
  const second = structuredClone(inputs.s365_kc.games[0]);
  second.startTime = afterLaunch.date;
  second.awayCompetitor.symbolicName = upcoming.away.key;
  second.homeCompetitor.symbolicName = upcoming.home.key;
  const fetcher = async input => {
    const url = new URL(input);
    if (url.pathname.endsWith('scoreboard')) {
      // ESPN 的 NFL scoreboard 只接受賽季＋週次；日期區間會回 HTTP 400。
      assert.equal(url.searchParams.get('dates'),'2026');
      assert.equal(url.searchParams.get('seasontype'),'2');
      return Response.json({events:url.searchParams.get('week') === '13' ? [...boards.get('20261203').events,afterLaunch] : []});
    }
    if (url.pathname.endsWith('/odds')) {
      requested.push(url.pathname.split('/').at(-2));
      return Response.json(inputs.core_odds);
    }
    if (url.pathname.endsWith('/allscores/')) return Response.json({games:[second]});
    if (url.pathname.endsWith('/game/')) return Response.json(inputs.s365_game);
    throw new Error('unexpected request: ' + input);
  };
  const rate = await buildNfl({dataDir,target,now:new Date('2026-12-07T14:00Z'),names,fetcher});
  const cache = await readJson(join(target,'nfl-games.json'));
  assert.deepEqual(requested,[complete.id]);
  const [early,late] = cache.games;
  assert.deepEqual(early.international.spread,{home:1.5,away:-1.5,source:'espn-draftkings'});
  assert.equal(early.international.total.line,43.5);
  assert.equal(rate.teams.KC.international.draftKings,true);
  assert.equal(late.scoreCheck,'pending');
  assert.equal(rate.games,1);
  assert.equal(late.international.spread,null);
  assert.equal(late.taiwan.spread.source,'taiwan');
  assert.equal(rate.teams.DET.taiwan,undefined);
  const pinPath = join(dataDir,'odds-history',nflInternationalHistory(2026));
  await saveJson(pinPath,{games:[{id:complete.id,international:{source:'pinnacle',close:{spread:3,total:43}}}]});
  await buildNfl({dataDir,target,now:new Date('2026-12-07T14:00Z'),names,fetcher});
  assert.equal((await readJson(join(target,'nfl-games.json'))).games[0].international.spread.source,'pinnacle');

  const ledgers = [{league:'nfl',games:[{
    id:'old-fixture-id',start:late.start,away:late.away.key,home:late.home.key,excluded:true,excludeReasons:['missing_odds'],
  }]}];
  const exclusions = new Map([['nfl',new Set([early.id])]]);
  const excluded = await buildNfl({dataDir,target,now:new Date('2026-12-07T14:00Z'),names,fetcher,exclusions,ledgers});
  assert.equal(excluded.games,0);
  assert.deepEqual(excluded.teams.KC.international.spread.all,{wins:0,losses:0,pushes:0,percent:null});
  assert.equal(excluded.teams.DET.international.spread.all.wins,0);
  assert.deepEqual(await readJson(join(target,'nfl.json')),excluded);
  assert.deepEqual((await readJson(join(target,'nfl-games.json'))).games.map(row => row.id),[early.id,late.id]);
});

async function nflVerificationUpdates(t, ratesDate = '2026-12-10') {
  const dataDir = await workspace(t);
  const target = join(dataDir,'cover-rates');
  await mkdir(target);
  const event = structuredClone(boards.get('20261206').events[0]);
  await saveJson(join(dataDir,'odds-history',nflInternationalHistory(2026)),{games:[
    {id:event.id,international:{source:'pinnacle',close:{spread:2.5,total:42.5}}},
  ]});
  const competition = event.competitions[0];
  const second = structuredClone(inputs.s365_kc.games[0]);
  second.startTime = event.date;
  second.awayCompetitor.symbolicName = upcoming.away.key;
  second.homeCompetitor.symbolicName = upcoming.home.key;
  const detail = structuredClone(inputs.s365_game);
  const requests = [];
  let available = true, update = 0;
  const setScore = (score, periods, confirm = true) => {
    competition.status = { ...boards.get('20261203').events[0].competitions[0].status, period:periods.length };
    for (const [i,side] of ['away','home'].entries()) {
      const team = competition.competitors.find(row => row.homeAway === side);
      team.score = String(score[i]);
      team.linescores = periods.map((pair,index) => ({period:index + 1,value:pair[i]}));
      if (confirm) second[side + 'Competitor'].score = detail.game[side + 'Competitor'].score = score[i];
    }
    if (confirm) detail.game.stages = periods.map(([away,home],index) => ({
      shortName:index === 4 ? 'OT' : 'Q' + (index + 1), awayCompetitorScore:away, homeCompetitorScore:home, isEnded:true,
    }));
  };
  const fetcher = async input => {
    const {pathname,searchParams} = new URL(input);
    if (pathname.endsWith('/football/nfl/scoreboard')) {
      return Response.json({events:['20261206','2026'].includes(searchParams.get('dates')) &&
        (!searchParams.has('week') || searchParams.get('week') === '13') ? [event] : []});
    }
    if (pathname.endsWith('/scoreboard')) return Response.json({events:[]});
    if (pathname.endsWith('/football/nfl/standings')) return Response.json(inputs.espn_st);
    if (pathname.endsWith('/allscores/') || pathname.endsWith('/web/game/')) {
      const list = pathname.endsWith('/allscores/');
      requests.push(list ? 'list' : 'detail');
      return available ? Response.json(list ? {games:[second]} : detail) : new Response(null,{status:404});
    }
    return new Response(null,{status:404});
  };
  const run = async (secondSourceAvailable = true) => {
    available = secondSourceAvailable;
    const minute = String(update++).padStart(2,'0');
    await build({dataDir,fetcher,interval:0,now:new Date('2026-12-07T00:' + minute + 'Z')});
    const snapshot = await readJson(join(dataDir,'today.json'));
    const daily = await readJson(join(dataDir,'daily','2026-12-07.json'));
    const snapshotStatus = data => data.leagues.find(row => row.id === 'nfl').games[0].scoreCheck;
    await buildNfl({dataDir,target,names,fetcher,now:new Date(ratesDate + 'T16:' + minute + 'Z')});
    const cache = await readJson(join(target,'nfl-games.json'));
    const rates = await readJson(join(target,'nfl.json'));
    const {wins,losses} = rates.teams.DET.international.spread.all;
    const result = { today:snapshotStatus(snapshot), daily:snapshotStatus(daily), cache:cache.games[0].scoreCheck,
      games:rates.games, wins, losses, requests:requests.splice(0) };
    t.diagnostic(JSON.stringify(result));
    return result;
  };
  return { run, setScore };
}

for (const date of ['2026-12-07','2026-12-10']) {
  test(`NFL 同比分更新 (${date}) 維持已核對及過盤率樣本，略過 365scores 重查`, async t => {
    const { run, setScore } = await nflVerificationUpdates(t,date);
    setScore([17,10],[[0,0],[10,7],[0,3],[0,0],[7,0]]);
    const verified = {today:'verified',daily:'verified',cache:'verified',games:1,wins:1,losses:0};
    assert.deepEqual(await run(),{...verified,requests:['list','detail','list','detail']});
    assert.deepEqual(await run(false),{...verified,requests:[]});
  });
}

test('NFL 更正總分、單節或延長比分時重新核對並更新過盤率樣本', async t => {
  const { run, setScore } = await nflVerificationUpdates(t);
  const periods = [[0,0],[10,7],[0,3],[0,0],[7,0]];
  const game = (status,games,wins,losses,requests) => ({today:status,daily:status,cache:status,games,wins,losses,requests});
  const both = ['list','detail','list','detail'];
  setScore([17,10],periods);
  assert.deepEqual(await run(),game('verified',1,1,0,both));
  const correctedQuarter = [[3,0],[7,7],...periods.slice(2)];
  setScore([17,10],correctedQuarter,false);
  assert.deepEqual(await run(),game('conflict',0,0,0,both));
  setScore([17,10],correctedQuarter);
  assert.deepEqual(await run(),game('verified',1,1,0,both));
  setScore([17,31],[[0,0],[10,7],[0,3],[7,21]]);
  assert.deepEqual(await run(),game('verified',1,0,1,both));

  const tied = [[0,0],[10,7],[0,3],[7,7]];
  setScore([17,17],tied);
  assert.deepEqual(await run(),game('verified',1,0,1,both));
  setScore([17,17],[...tied,[0,0]],false);
  assert.deepEqual(await run(),game('pending',0,0,0,both));
  setScore([17,17],[...tied,[0,0]]);
  assert.deepEqual(await run(),game('verified',1,0,1,both));
});

const assets = Object.fromEntries(await Promise.all(['live','format','detail','app'].map(async key =>
  [key,await readFile(new URL('../assets/' + key + '.js',import.meta.url),'utf8')])));
function markup(nflGame, width, now, stamp, focus = '', rates = {}, {oddsStatus = '已取得', cachedFormat = false} = {}) {
  const view = {};
  const main = {};
  const nfl = { ...league, games:[nflGame], schedule:{status:'ok'} };
  const context = vm.createContext({
    document:{querySelector:() => null,querySelectorAll:() => [],getElementById:id => ({main,view})[id]},
    location:{href:'https://phase1.test/',search:focus ? '?focus=' + focus + '&day=today' : '?day=today'},URL,URLSearchParams,localStorage:{getItem:() => null},
    Date:class extends Date { static now() { return Date.parse(now); } },
    matchMedia:query => ({matches:query === '(min-width:1024px)' && width >= 1024}),
    snapshot:{date:day(nflGame.start),tomorrow:'2026-12-08',leagues:[nfl]},
    nflGame,nfl,stamp,rates,oddsStatus,result:{},
  });
  for (const key of ['live','format','detail']) vm.runInContext(assets[key],context);
  if (cachedFormat) delete context.Phase1Format.nflOddsStale;
  const bootstrap = assets.app.lastIndexOf('\n  applyTheme();');
  vm.runInContext(assets.app.slice(0,bootstrap) + `
    data = snapshot;
    nflOddsStatus = {status:oddsStatus,checkedAt:stamp};
    coverRates = rates;
    renderHome();
    const card = {};
    renderExport(card);
    result = {head:get('main').innerHTML, list:get('view').innerHTML, detail:peekHtml(nflGame,nfl),
      full:nflMatch(nflGame,nfl,true), share:card.innerHTML};
  })();`,context);
  return context.result;
}

const fullOdds = html => html.match(/<table[^>]+aria-label="全場盤口"[\s\S]*?<\/table>/)?.[0];
const columns = table => [...table.matchAll(/<th scope="col"[^>]*>([^<]+)/g)].map(match => match[1]);
const layoutTime = '2026-12-04T10:00:00+08:00';
const scheduled = {
  ...upcoming, start:'2026-12-06T18:00:00Z',
  away:nflTeam('SF'), home:nflTeam('NYG'),
  currentRecords:[{ rank:2, overall:'10-3' },{ rank:4, overall:'2-11-1' }],
  odds:{taiwan:{code:'802',spread:6.5,total:45.5,open:{spread:6.5,total:46.5}}},
};

test('抓取失敗時，即使盤口剛擷取也在 NFL 列表、單場與圖卡顯示過期提示', () => {
  const game = {...scheduled,odds:{taiwan:{...scheduled.odds.taiwan,capturedAt:layoutTime}}};
  for (const width of [390,1280]) {
    for (const status of ['來源拒絕存取','本次未取得','已取得']) {
      const {list,detail,full,share} = markup(game,width,layoutTime,layoutTime,'',{}, {oddsStatus:status,cachedFormat:true});
      for (const html of [list,detail,full,share]) {
        assert.equal(html.includes('資料可能過期'), status !== '已取得');
      }
    }
  }
});

test('快取舊版 format.js 時仍以擷取時間或檢查時間判斷是否超過 12 小時', () => {
  const stale = new Date(Date.parse(layoutTime) - 12 * 3600000 - 1000).toISOString();
  const boundary = new Date(Date.parse(layoutTime) - 12 * 3600000).toISOString();
  for (const [capturedAt,checkedAt,expected] of [
    [stale,layoutTime,true], [boundary,stale,false], [undefined,stale,true], [undefined,undefined,false],
  ]) {
    const game = {...scheduled,odds:{taiwan:{...scheduled.odds.taiwan,capturedAt}}};
    const {list} = markup(game,390,layoutTime,checkedAt,'',{}, {cachedFormat:true});
    assert.equal(list.includes('資料可能過期'),expected);
  }
});

test('達陣數大小顯示隊名、樣本和分布，達五場才列場均達陣與被達陣', () => {
  const touchdowns = [[1,2],[2,2],[3,2],[4,2],[7,0]];
  const market = {name:'[達陣數]大小 5',line:5};
  const game = {...scheduled,pregame:{sides:[{markets:[],touchdowns},{markets:[],touchdowns:touchdowns.slice(0,4)}]},
    odds:{taiwan:{markets:[market,market,{name:'[總分]大小',line:46.5},{name:'達陣數大小 5.5',line:4.5}]}}};
  const panel = game => markup(game,390,layoutTime,layoutTime).detail.match(/<div class="nfl-touchdown-data">([\s\S]*?)<\/div>/)?.[1];
  const row = (label,first,second) => `<th scope="row">${label}</th><td>${first}</td><td>${second}</td>`;
  const detail = panel(game);
  assert.match(detail,/<h3>達陣數大小<\/h3>/);
  assert.deepEqual(columns(detail),['歷史紀錄',game.away.name,game.home.name]);
  assert.ok(detail.includes(row('樣本（場）',5,'累積中')));
  assert.ok(detail.includes(row('兩隊合計場均達陣','5.0','累積中')));
  assert.ok(detail.includes(row('場均達陣／被達陣','3.4／1.6','累積中')));
  for (const label of ['3 次以下','4 次','5 次','6 次','7 次以上']) {
    assert.ok(detail.includes(row('總達陣數 ' + label + '（場）',1,'累積中')));
  }
  assert.doesNotMatch(detail,/本場門檻|高於門檻|等於門檻|低於門檻/);
  assert.match(detail,/歷史場次包含延長賽。/);
  assert.doesNotMatch(detail,/ESPN|365scores|NFLverse|Pinnacle|贏錢|獲利|優勢|穩賺|必勝/i);
  const unlisted = panel({...game,odds:{taiwan:{markets:[]},international:{markets:[market]}}});
  assert.equal(unlisted,detail);
  assert.doesNotMatch(unlisted,/本場門檻|高於門檻|等於門檻|低於門檻/);
  assert.equal(panel(scheduled),undefined);

  const archive = [{start:game.start,away:game.away.name,home:game.home.name,taiwan:game.odds.taiwan}];
  assert.deepEqual(nflTaiwanOdds(archive,game).markets,[market,market]);
});

test('美式足球過盤率排除帳本缺盤、缺分與比分衝突，滿 10 場才顯示百分比', async () => {
  const market = {spread:{away:-2.5,home:2.5},total:{line:42.5,source:'espn-draftkings'}};
  const games = Array.from({length:format.coverMinimum + 3},(_,index) => ({
    ...scheduled, id:String(index), start:new Date(Date.UTC(2026,11,7 + index,1)).toISOString(),
    status:'final', score:[17,10], scoreCheck:'verified', international:market, taiwan:market,
  }));
  const ledgerRows = ['missing_odds','missing_score','score_conflict'].map((reason,index) => ({
    id:reason === 'score_conflict' ? 'old-score-conflict-id' : games[index].id,
    start:reason === 'score_conflict' ? new Date(Date.parse(games[index].start) + 3600000).toISOString() : games[index].start,
    away:games[index].away.key, home:games[index].home.key, excluded:true, excludeReasons:[reason],
  }));
  const ledgers = [{league:'nfl',games:[...ledgerRows,{id:games[3].id,excluded:false}]}];
  const exclusions = await loadLedgerExclusions(undefined,ledgers);
  const fixtures = ledgerExcludedFixtures(ledgers,'nfl');
  const rejected = [
    {...games.at(-1), id:'no-score', score:[17,null]},
    {...games.at(-1), id:'unverified', scoreCheck:'pending'},
  ];
  const nine = nflRatesFromGames([...games.slice(0,-1),...rejected],names.nfl,2026,exclusions.get('nfl'),fixtures);
  const ten = nflRatesFromGames([...games,...rejected],names.nfl,2026,exclusions.get('nfl'),fixtures);
  assert.equal(nine.games,9);
  assert.equal(ten.games,10);
  assert.equal(ten.teams.SF.taiwan,undefined);
  {
    const kind = 'international';
    assert.deepEqual(nine.teams.SF[kind].spread.all,{wins:9,losses:0,pushes:0,percent:null});
    assert.deepEqual(nine.teams.SF[kind].total.all,{wins:0,losses:9,pushes:0,percent:null});
    assert.deepEqual(ten.teams.SF[kind].spread.away,{wins:10,losses:0,pushes:0,percent:100});
    assert.deepEqual(ten.teams.SF[kind].spread.favorite,ten.teams.SF[kind].spread.away);
    assert.deepEqual(ten.teams.NYG[kind].spread.all,{wins:0,losses:10,pushes:0,percent:0});
    assert.deepEqual(ten.teams.SF[kind].total.all,{wins:0,losses:10,pushes:0,percent:0});
  }
  const partial = {...games.at(-1),international:{spread:{away:null,home:null},total:market.total}};
  const split = nflRatesFromGames([...games.slice(3,-1),partial],names.nfl,2026).teams.SF.international;
  assert.deepEqual(split.spread.all,nine.teams.SF.international.spread.all);
  assert.deepEqual(split.total.all,ten.teams.SF.international.total.all);

  const rateHtml = nfl => markup(scheduled,390,layoutTime,undefined,'',{nfl}).detail.split('<h3>本季過盤率</h3>')[1] ?? '';
  assert.equal(rateHtml(nine),'');
  assert.equal(rateHtml(ten),'');
  const valid = games.slice(3);
  assert.match(rateHtml(nflRatesFromGames(valid.slice(0,-1),names.nfl,2026)),/<dt>全部<\/dt><dd>累積中<\/dd>/);
  assert.doesNotMatch(rateHtml(nine),/%|\d+勝|\d+負/);
  assert.match(rateHtml(nflRatesFromGames(valid,names.nfl,2026)),/<dt>全部<\/dt><dd>10勝0負 100%<\/dd>/);
  assert.match(rateHtml(nflRatesFromGames(valid,names.nfl,2026)),/<p>大分開出率 0勝10負 0%<\/p>/);
  assert.doesNotMatch(rateHtml(nflRatesFromGames(valid,names.nfl,2026)),/\d{2}\/\d{2}|另一家|起記錄/);
  const oldSnapshot = structuredClone(nine);
  oldSnapshot.teams.SF.international.spread.all.percent = 100;
  assert.doesNotMatch(rateHtml(oldSnapshot),/%/);
});

test('美式足球篩選、橢圓縫線 SVG、開球時間、客主標籤與抽屜右上釘選', () => {
  const mobile = markup(scheduled,390,layoutTime);
  const desktop = markup(scheduled,1280,layoutTime);
  assert.match(mobile.head,/data-sport="nfl"[^>]*>美式足球/);
  for (const html of [mobile.list,desktop.list,mobile.detail]) {
    assert.match(html,/<span class="league-badge nfl-badge"><svg[^>]*>\s*<ellipse[^>]*rx="9" ry="6"[^>]*\/><path d="[^"]+"\/>\s*<\/svg>美式足球<\/span>/);
    assert.doesNotMatch(html,/<circle|尚無資料|開盤/);
    const table = fullOdds(html);
    assert.deepEqual(columns(table),['讓分','大小']);
    assert.match(table,/>運彩<\/th>.*-6\.5.*45\.5.*>國際<\/th><td>–<\/td><td>–<\/td>/s);
  }
  assert.match(mobile.list,/<div class="nfl-tile-top">.*<time class="nfl-kickoff"[^>]*>02:00<\/time><\/div>/s);
  assert.match(mobile.list,/>未開賽</);
  assert.match(desktop.list,/<time class="nfl-kickoff"[^>]*>02:00<\/time><small>週一<\/small>/);
  assert.match(desktop.list,/<small>客<\/small><span class="nfl-desktop-name">舊金山四九人.*<small>主<\/small><span class="nfl-desktop-name">紐約巨人/s);
  assert.match(mobile.detail,/<div class="pk-head nfl-peek-head">.*<button[^>]*class="pk-pin"[^>]*>＋ 釘選<\/button>\s*<button[^>]*class="pk-close"[^>]*>×/s);
  assert.match(mobile.detail,/<small>客<\/small><strong>舊金山四九人<\/strong>\s*<span>第 2 名・10 勝 3 負.*<b>VS<\/b>.*<small>主<\/small><strong>紐約巨人<\/strong>\s*<span>第 4 名・2 勝 11 負 1 和/s);
  const pregame = mobile.detail.split('<summary>賽前分析</summary>')[1];
  assert.match(pregame,/<dt>主場<\/dt>.*<dt>客場<\/dt>/s);
  assert.doesNotMatch(pregame,/<dt>全部<\/dt>|10-3|2-11-1/);
  assert.equal(fullOdds(desktop.list),fullOdds(mobile.detail));
  for (const html of [mobile.head,mobile.list,desktop.list,mobile.detail,desktop.detail,mobile.share,desktop.share]) {
    assert.doesNotMatch(html,/\bNFL\b/);
  }
  assert.equal(league.name,'美式足球');
});

function homeHtml(snapshot, width = 1024, now = '2026-12-07T04:00:00+08:00') {
  const view = {}, main = {};
  const context = vm.createContext({
    document:{querySelector:() => null,querySelectorAll:() => [],getElementById:id => ({main,view})[id]},
    location:{href:'https://phase1.test/',search:'?day=today'},URL,URLSearchParams,localStorage:{getItem:() => null},
    Date:class extends Date { static now() { return Date.parse(now); } },
    matchMedia:query => ({matches:query === '(min-width:1024px)' && width >= 1024}),
    snapshot, result:'',
  });
  for (const key of ['live','format','detail']) vm.runInContext(assets[key],context);
  const bootstrap = assets.app.lastIndexOf('\n  applyTheme();');
  vm.runInContext(assets.app.slice(0,bootstrap) + `
    data = snapshot;
    renderHome();
    result = get('view').innerHTML;
  })();`,context);
  return context.result;
}

test('沒有比賽的聯賽：賽程有抓到只寫今天沒有比賽，抓失敗才寫賽程尚未取得', () => {
  const football = (id,name,schedule,next) => ({id,name,sport:'football',schedule,games:[],...(next ? {next} : {})});
  const html = homeHtml({
    date:'2026-12-07', tomorrow:'2026-12-08',
    leagues:[
      {id:'nfl',name:'美式足球',sport:'nfl',schedule:{status:'ok'},games:[scheduled]},
      football('eng.1','英超',{status:'ok'},{start:'2026-12-10T20:00:00Z',away:{name:'阿森納'},home:{name:'切爾西'}}),
      football('esp.1','西甲',{status:'ok'}),
      football('ita.1','義甲',{status:'missing'}),
    ],
  });
  assert.match(html,/<b>英超<\/b> 今天沒有比賽，下一場 /);
  assert.match(html,/<b>西甲<\/b> 今天沒有比賽<\/li>/);
  assert.match(html,/<b>義甲<\/b> 賽程尚未取得<\/li>/);
  assert.doesNotMatch(html,/今天沒有比賽，賽程尚未取得/);
  assert.doesNotMatch(html,/下一場\s*<span class="market-missing">尚未取得/);
  assert.doesNotMatch(html,/\bNFL\b/);
});

test('終場的比分核對、資料時間及賽後數據仍顯示，節次僅在實際進入延長時加欄', () => {
  const pending = { ...realScore(),scoreCheck:'pending',neutralSite:true,
    nflStats:nflSummary(inputs.sum,complete).stats,nflScoring:nflSummary(inputs.sum,complete).scoring };
  const mobile = markup(pending,390,'2026-12-04T21:06:00+08:00','2026-12-04T09:05:00+08:00');
  assert.match(mobile.list,/終場.*比分待確認/s);
  assert.doesNotMatch(mobile.list,/不讓分|第1節/);
  assert.match(mobile.list,/資料可能過期/);
  assert.doesNotMatch(mobile.list,/\d{2}:\d{2} 更新/);
  assert.match(mobile.detail,/上半場 9–7/);
  assert.match(mobile.detail,/data-score-side="away"[^>]*>17<\/b>.*data-score-side="home"[^>]*>10<\/b>/s);
  assert.match(mobile.detail,/中立場地.*賽後數據.*399.*得分過程/s);
  assert.doesNotMatch(mobile.detail,/過盤<\/small>|開小<\/small>|ESPN|Pinnacle|DraftKings/);
  const desktop = markup({ ...pending,scoreCheck:'verified' },1280,'2026-12-04T20:06:00+08:00','2026-12-04T09:05:00+08:00');
  assert.match(desktop.list,/>第1節<.*>第2節<.*>第3節<.*>第4節</s);
  assert.doesNotMatch(desktop.list,/>延長<|資料可能過期|不讓分/);
  const recent = { ...pending, odds:{ ...pending.odds,
    taiwan:{ ...pending.odds.taiwan, capturedAt:'2026-12-04T12:00:00Z' } } };
  const { list, detail } = markup(recent,390,'2026-12-04T21:06:00+08:00','2026-12-04T09:05:00+08:00');
  assert.doesNotMatch(list,/12\/04 20:00 更新/);
  assert.doesNotMatch(detail,/12\/04 20:00 更新/);
  assert.doesNotMatch(list,/09:05 更新|資料可能過期/);
  assert.match(fullOdds(desktop.detail),/<b>-2\.5<\/b><\/span><\/td>/);
  for (const fixture of [overtime,tie,{...overtime,status:'live',nflPeriod:5,nflPeriods:{quarters:fourQuarters,overtime:null}}]) {
    const {list,detail} = markup(fixture,1280,layoutTime);
    assert.match(list,/>延長<\/th>/);
    assert.match(detail,/>延長<\/th>/);
  }
  const notPlayed = markup({...scheduled,nflPeriod:5,nflPeriods:{overtime:[null,null]}},1280,layoutTime);
  assert.doesNotMatch(notPlayed.list,/>延長<\/th>/);
  const noOvertime = markup({...realScore(),nflPeriods:{quarters:fourQuarters,overtime:[null,null]}},1280,layoutTime);
  assert.doesNotMatch(noOvertime.detail,/>延長<\/th>/);
});

const longNamesGame = (base = realScore()) => ({
  ...base,
  away:nflTeam('CIN'),
  home:nflTeam('JAX'),
  records:['10-10-1','10-10-1'],
  odds:{
    taiwan:{
      ...base.odds.taiwan,
      spreadPrice:{away:1.8,home:2}, totalPrice:{over:1.9,under:1.95},
      markets:[
        {code:'66',line:2.5,options:[{side:'away',price:1.8},{side:'home',price:2}]},
        {code:'235',options:[{side:'away',price:2},{side:'home',price:2},{side:'draw',price:4}]},
        {code:'228',line:16.5,options:[{side:'over',price:2},{side:'under',price:1.8}]},
      ],
    },
    international:{
      spread:12.5,total:24.5,moneyline:{away:3.25,home:1.2},
      markets:{half:{total:26.5},homeTotal:{total:12.5,totalPrice:{over:1.9,under:1.9}}},
    },
  },
});
test('手機盤口與隊名使用短隊名，桌面及抽屜保留全名，缺盤以格內橫線提示', () => {
  const fixtureGame = longNamesGame();
  const mobile = markup(fixtureGame,390,layoutTime);
  assert.deepEqual([...mobile.list.matchAll(/class="nfl-tile-name">([^<]+)/g)].map(match => match[1]),['孟加拉虎','美洲豹']);
  assert.deepEqual([...mobile.list.matchAll(/class="nfl-market-team">([^<]+)/g)].map(match => match[1]),['孟加拉虎','孟加拉虎']);

  delete fixtureGame.odds.international;
  const {list,detail} = markup(fixtureGame,1440,layoutTime);
  assert.match(list,/辛辛那提孟加拉虎/);
  assert.match(list,/傑克森維爾美洲虎/);
  assert.equal(fullOdds(list),fullOdds(detail));
  assert.equal([...fullOdds(list).matchAll(/>國際<\/th>/g)].length,1);
  assert.match(fullOdds(list),/>國際<\/th><td>–<\/td><td>–<\/td>/);
  for (const html of [fullOdds(list),fullOdds(detail)]) assert.doesNotMatch(html,/尚無資料|不讓分/);
});

test('運彩首次盤口緊接抽屜主表，只有與最新的讓分或大小不同時才顯示', () => {
  const withChange = markup(scheduled,390,layoutTime);
  assert.match(withChange.detail,/<\/table><p class="nfl-first-odds">運彩首次盤口 大小 46\.5<\/p>/);
  assert.doesNotMatch(withChange.list,/運彩首次盤口/);
  for (const open of [{spread:'6.5',total:45.5}, {spread:6.5}, null]) {
    const match = {...scheduled,odds:{taiwan:{...scheduled.odds.taiwan,open}}};
    assert.doesNotMatch(markup(match,390,layoutTime).detail,/運彩首次盤口/);
  }
  const spreadChanged = {...scheduled,odds:{taiwan:{spread:6.5,total:45.5,open:{spread:0,total:45.5}}}};
  assert.match(markup(spreadChanged,390,layoutTime).detail,/運彩首次盤口 巨人 0\.0<\/p>/);
});

test('進行中過盤結果是讓分下方的獨立小標籤，未完賽圖卡使用賽況快照', () => {
  const inPlay = {...scheduled,odds:{...scheduled.odds,international:{spread:6.5}},status:'live',score:[17,14],nflPeriod:3,liveDetail:'第3節 剩 08:12'};
  const mobile = markup(inPlay,390,layoutTime);
  assert.match(mobile.list,/<span class="nfl-live-clock">第 3 節 08:12<\/span>/);
  assert.match(fullOdds(mobile.list),/49人<\/span> <b>-6\.5<\/b><\/span><small class="nfl-market-result">（目前巨人過盤）<\/small><\/td>/);
  assert.match(mobile.share,/<h1>賽況快照<\/h1>/);
  assert.match(markup(scheduled,390,layoutTime).share,/<h1>賽況快照<\/h1>/);
  assert.match(markup(realScore(),390,layoutTime).share,/<h1>明天賽程<\/h1>/);
  assert.match(markup(inPlay,390,layoutTime,undefined,'nba').share,/<h1>今日賽事 · NBA 賽事<\/h1>/);
});

test('半場與節次盤口預設收合，四種玩法對照兩個來源並省略空白區塊', () => {
  const fixtureGame = longNamesGame();
  fixtureGame.odds.international.markets.first = {spread:0,total:9.5};
  const {detail} = markup(fixtureGame,390,layoutTime);
  const extras = detail.match(/<details data-disclosure="nfl-markets\/[^"]+"\s*><summary>半場與節次盤口<\/summary>(.*?)<\/details>/s)?.[1];
  assert.ok(extras);
  assert.deepEqual([...extras.matchAll(/<table[^>]+aria-label="([^"]+)"/g)].map(match => match[1]),['上半場','第1節','客隊大小','主隊大小']);
  assert.match(extras,/aria-label="第1節".*<th scope="col">讓分<\/th><th scope="col">大小<\/th>.*>運彩<\/th><td>–<\/td><td>–<\/td>.*國際.*0\.0.*9\.5/s);
  assert.doesNotMatch(extras,/不讓分|單雙|尚無資料/);

  delete fixtureGame.odds.international;
  const localOnly = markup(fixtureGame,390,layoutTime).detail;
  assert.match(localOnly,/aria-label="客隊大小".*國際<\/th><td>–<\/td>/s);
  assert.doesNotMatch(localOnly,/aria-label="主隊大小"|aria-label="第1節"/);

  fixtureGame.odds.taiwan.markets = fixtureGame.odds.taiwan.markets.filter(row => row.code === '235');
  const noExtras = markup(fixtureGame,390,layoutTime).detail;
  assert.match(noExtras,/<summary>半場與節次盤口<\/summary><p class="muted">–<\/p><\/details>/);

});

test('舊版 NFL 賽事缺季別、盤口及過盤率時仍顯示抽屜', () => {
  const game = {...scheduled};
  delete game.season;
  delete game.odds;
  delete game.pregame;
  const {detail} = markup(game,390,layoutTime);
  assert.equal([...fullOdds(detail).matchAll(/<td>–<\/td>/g)].length,4);
  assert.doesNotMatch(detail,/<h3>本季過盤率<\/h3>/);
});

const require = createRequire(import.meta.url);
const chrome = process.env.CHROME_BIN || ['/usr/bin/google-chrome-stable','/usr/bin/google-chrome','/usr/bin/chromium'].find(existsSync);

test('Chrome 量測 NFL 卡片、抽屜與單場盤口，並操作釘選', {skip:!browserAvailable()}, async t => {
  const {chromium} = require('playwright-core');
  let browser;
  try {
    browser = await chromium.launch({executablePath:chrome});
  } catch (error) {
    if (/crashpad[^\n]*Operation not permitted|sandbox_host_linux[^\n]*Operation not permitted/.test(error.message)) {
      t.skip('執行環境的沙箱阻止 Chrome 啟動');
      return;
    }
    throw error;
  }
  t.after(() => browser.close());

  const files = new Map([
    ['/', ['text/html',await readFile(new URL('../index.html',import.meta.url),'utf8')]],
    ['/assets/home.css', ['text/css',await readFile(new URL('../assets/home.css',import.meta.url),'utf8')]],
    ['/assets/pregame.css', ['text/css',await readFile(new URL('../assets/pregame.css',import.meta.url),'utf8')]],
    ...Object.entries(assets).map(([key,body]) => ['/assets/' + key + '.js',['text/javascript',body]]),
  ]);
  const date = day(complete.start);
  for (const width of [320,360,390,440,1024,1200,1440]) {
    await t.test(width + 'px', async t => {
      const page = await browser.newPage({viewport:{width,height:900}});
      t.after(() => page.close());
      const fixtureGame = {...longNamesGame(),status:'live',nflPeriod:4,liveDetail:'第4節 剩 09:42'};
      fixtureGame.odds.international.markets.first = {total:9.5};
      fixtureGame.odds.international.total = 39.5;
      fixtureGame.odds.international.moneyline = {away:1.18,home:5.24};
      const touchdowns = [[1,2],[2,2],[3,2],[4,2],[7,0]];
      fixtureGame.pregame = {locked:true,sides:[{touchdowns},{touchdowns}]};
      // 390px 仍須支援第一輪快照，舊的隊伍資料沒有 short。
      if (width === 390) {
        delete fixtureGame.away.short;
        delete fixtureGame.home.short;
      }
      const snapshot = {schema:1,date,tomorrow:'2026-12-05',leagues:[{...league,games:[fixtureGame]}]};
      await page.route('**/*', route => {
        const address = new URL(route.request().url());
        if (address.hostname !== 'phase1.test') return route.fulfill({status:404});
        if (address.pathname === '/data/today.json') return route.fulfill({json:snapshot});
        if (address.pathname === '/data/team-names.json') return route.fulfill({json:names});
        const file = files.get(address.pathname);
        return file ? route.fulfill({contentType:file[0] + '; charset=utf-8',body:file[1]}) : route.fulfill({status:404});
      });
      await page.goto('https://phase1.test/?day=today');
      const card = page.locator('#main[aria-busy=false] .gt-nfl');
      await card.waitFor();
      const fits = async (locator, label) => {
        const widths = await locator.evaluateAll(nodes => nodes.map(({scrollWidth,clientWidth}) => [scrollWidth,clientWidth]));
        assert.ok(widths.length > 0,label);
        for (const [scroll,client] of widths) assert.ok(client > 0 && scroll <= client,`${width}px ${label} ${scroll} > ${client}`);
      };
      await fits(card,'卡片');
      const mini = card.getByRole('table',{name:'全場盤口'});
      assert.deepEqual(await mini.getByRole('columnheader').allTextContents(),['讓分','大小']);
      await fits(mini.locator('td'),'迷你盤口表');
      if (width < 1024) {
        assert.deepEqual(await card.locator('.nfl-tile-name').allTextContents(),['孟加拉虎','美洲豹']);
        assert.deepEqual(await card.locator('.nfl-market-team').allTextContents(),['孟加拉虎','孟加拉虎']);
        const cover = mini.getByText('（目前美洲豹過盤）',{exact:true}).first();
        assert.ok(await cover.evaluate(node => {
          const style = getComputedStyle(node);
          return style.display === 'block' && parseFloat(style.fontSize) <= 11 &&
            node.getBoundingClientRect().top >= node.previousElementSibling.getBoundingClientRect().bottom - 1;
        }));
      } else {
        const teamNames = card.locator('.nfl-desktop-name');
        assert.deepEqual(await teamNames.allTextContents(),['辛辛那提孟加拉虎','傑克森維爾美洲虎']);
        await fits(teamNames,'桌面全隊名');
        assert.ok(await teamNames.evaluateAll(nodes => nodes.every(node => {
          const style = getComputedStyle(node);
          return style.textOverflow === 'clip' && parseFloat(style.fontSize) >= 13;
        })));
      }
      await card.locator('.gt-hit').click({position:{x:20,y:40}});
      const drawer = page.locator('#peek');
      assert.equal((await drawer.boundingBox()).width,Math.min(width,440));
      const primary = drawer.getByRole('table',{name:'全場盤口'});
      assert.deepEqual(await primary.getByRole('columnheader').allTextContents(),['讓分','大小']);
      await fits(primary,'抽屜主表');
      await fits(drawer.locator('.nfl-peek-head, .nfl-peek-matchup'),'抽屜標頭與對戰區');
      const pin = drawer.getByRole('button',{name:'＋ 釘選',exact:true});
      const close = drawer.getByRole('button',{name:'關閉'});
      const [pinRect,closeRect] = await Promise.all([pin.boundingBox(),close.boundingBox()]);
      assert.ok(pinRect.x + pinRect.width <= closeRect.x && closeRect.x - (pinRect.x + pinRect.width) <= 8);
      if (width === 390) {
        await pin.click();
        const unpin = drawer.getByRole('button',{name:'取消釘選',exact:true});
        assert.equal(await unpin.getAttribute('aria-pressed'),'true');
        assert.equal(await card.getByRole('button',{name:'取消釘選'}).getAttribute('aria-pressed'),'true');
        await unpin.click();
        assert.equal(await pin.getAttribute('aria-pressed'),'false');
      }
      const more = drawer.locator('details').filter({has:page.locator('summary',{hasText:'半場與節次盤口'})});
      assert.equal(await more.getAttribute('open'),null);
      await more.locator('summary').click();
      assert.equal(await more.locator('table').count(),4);
      await fits(more,'半場與節次盤口');
      await fits(more.locator('table, td'),'半場與節次盤口表格');
      await drawer.locator('.nfl-pregame summary').click();
      const touchdownPanel = drawer.locator('.nfl-touchdown-data');
      assert.equal(await touchdownPanel.locator('tbody tr').count(),8);
      await fits(touchdownPanel.locator('table, th, td'),'達陣數大小表格');
      await fits(drawer.locator('.pk-scroll'),'抽屜捲動區');

      if (width === 390 || width === 1200) {
        await page.goto('https://phase1.test/?game=' + fixtureGame.id);
        const full = page.locator('.nfl-game-page').getByRole('table',{name:'全場盤口'});
        await full.waitFor();
        assert.deepEqual(await full.getByRole('columnheader').allTextContents(),['讓分','大小','不讓分']);
        await fits(full.locator('th, td'),'單場盤口表');
        const {headings,values,odds,results} = await full.evaluate(table => {
          const textBox = node => {
            const range = document.createRange();
            range.selectNodeContents(node);
            const {left,right,top,bottom,height} = range.getBoundingClientRect();
            return {left,right,top,bottom,height,lineHeight:parseFloat(getComputedStyle(node).lineHeight)};
          };
          const headings = table.tHead.rows[0].cells;
          const row = table.tBodies[0].rows[1];
          const values = [...row.querySelectorAll('.nfl-market-value, .nfl-moneyline-value')];
          return {
            headings:Array.from(headings).slice(1).map(textBox),
            values:values.map(textBox),
            odds:values.map(node => textBox(node.querySelector('b') ?? node)),
            results:values.flatMap((node,column) => {
              const result = node.nextElementSibling;
              return result?.matches('.nfl-market-result') ? [{column,text:result.textContent,...textBox(result)}] : [];
            }),
          };
        });
        assert.equal(odds.length,3);
        for (const row of [headings,values]) {
          for (let i = 1; i < row.length; i++) assert.ok(row[i].left - row[i-1].right >= 8,'欄間距');
        }
        assert.ok([...headings,...odds].every(({height,lineHeight}) => height < 1.5 * lineHeight),'表頭、盤口數字與賠率保持單行');
        assert.ok(headings.every(({left},i) => Math.abs(left - values[i].left) <= 1),'表頭與數值對齊');
        assert.deepEqual(results.map(({text}) => text),['（目前傑克森維爾美洲虎過盤）','目前辛辛那提孟加拉虎領先']);
        for (const {column,top,left,height,lineHeight} of results) {
          assert.ok(top >= values[column].bottom - 1 && Math.abs(left - values[column].left) <= 1,'賽中結果另起一行並靠左對齊');
          assert.ok(height < 1.5 * lineHeight,'賽中結果保持完整');
        }
      }
    });
  }
});
