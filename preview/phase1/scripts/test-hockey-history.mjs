import assert from 'node:assert/strict';
import test from 'node:test';
import { backfillRegulationGoals, collectSeasonHistory, hockeyForm, hockeyMarketPregame,
  regulationGoals, verifiedHistoryGame } from './hockey-history.mjs';

const teams = ['WPG','UTA'];
const shootout = {
  id:'401892844',start:'2026-12-03T02:30:00.000Z',teams,score:[5,6],finish:'shootout',
  periods:[[2,1],[2,3],[1,1]],stage:2,status:'final',
};
const official = {...shootout,id:2026020447,start:'2026-12-03T02:10:00.000Z',zone:'America/Denver'};

test('球季只收終場與方式雙源相符的賽事，點球勝方只比 60 分鐘多一球', () => {
  const game = verifiedHistoryGame(shootout,official);
  assert.deepEqual(game.score,[5,6]);
  assert.deepEqual(game.regulation,[5,5]);
  assert.equal(verifiedHistoryGame({...shootout,finish:'regulation'},official),null);
  assert.equal(verifiedHistoryGame({...shootout,score:[5,7]},{...official,score:[5,7]}),null);
  assert.equal(verifiedHistoryGame({...shootout,periods:[null,...shootout.periods.slice(1)]},official).regulation,null);
});

test('球季補歷史按主客與日期核唯一場，已核日期只更新當日新完賽', async () => {
  const args = {
    seasonStart:'2026-12-02',firstEastern:'2026-12-03',primaryGames:[],officialGames:[],
    loadEspn:async dates => dates.map(() => ({data:[shootout]})),
    loadOfficial:async date => ({data:{games:[official],dates:[date]}})
  };
  const archive = await collectSeasonHistory(args);
  assert.deepEqual(archive.checked,['2026-12-02']);
  assert.deepEqual(archive.games.map(game => game.id),[official.id]);
  const previous = await collectSeasonHistory({...args,previous:archive,loadEspn:async dates => {
    assert.deepEqual(dates,[]);
    return [];
  },loadOfficial:async () => assert.fail('已確認日期不應重抓')});
  assert.deepEqual(previous,archive);
});

test('近況與統計只用開球前歷史，兩種戰績、分節場均與節末狀態分算', () => {
  const row = verifiedHistoryGame(shootout,official);
  const game = {start:'2026-12-04T02:00:00Z',teams};
  const {recent,meetings,form} = hockeyForm([row,{...row,start:'2026-12-05T00:00:00Z'}],game);
  assert.equal(meetings.length,1);
  assert.equal(recent[0].length,1);
  assert.equal(recent[0][0].teams[1].name,'猶他猛獁');
  assert.equal(form[0].final.record.losses,1);
  assert.equal(form[0].regulation.record.draws,1);
  assert.equal(form[0].overtime,1);
  assert.equal(form[0].shootout,1);
  assert.equal(form[0].periods[1].scored,2);
  assert.deepEqual(form[0].regulation.goalTotals,[10]);
  assert.deepEqual(form[0].final.goalTotals,[11]);
  assert.deepEqual(form[0].regulation.sides[0].goalMargins,[0]);
  assert.deepEqual(form[1].final.sides[1].goalMargins,[1]);
  assert.equal(form[0].periods[1].combined,5);
  assert.deepEqual(form[0].periods[1].result,{wins:0,draws:0,losses:1});
  assert.deepEqual(form[0].periods.map(period => period.atEnd),[
    {wins:1,draws:0,losses:0},{wins:0,draws:1,losses:0},{wins:0,draws:1,losses:0}
  ]);
});

function landing(game,goals,extra = []) {
  const scores = [0,0];
  return {id:game.id,gameType:2,gameState:'OFF',
    awayTeam:{abbrev:game.teams[0],score:game.score[0]},homeTeam:{abbrev:game.teams[1],score:game.score[1]},
    summary:{scoring:[
      ...[1,2,3].map(number => ({periodDescriptor:{number,periodType:'REG'},
        goals:goals.filter(([p]) => p === number).map(([,side,timeInPeriod]) => {
          scores[side]++;
          return {teamAbbrev:{default:game.teams[side]},timeInPeriod,awayScore:scores[0],homeScore:scores[1]};
        })})),...extra,
    ]}};
}

test('逐球進球比對客主、進球次序與前三節比分，加時和點球一律排除', () => {
  const game = verifiedHistoryGame(shootout,official);
  const goals = [
    [1,1,'01:10'],[1,0,'13:00'],[1,0,'13:00'],
    [2,0,'01:03'],[2,1,'03:00'],[2,1,'10:00'],[2,1,'13:00'],[2,0,'20:00'],
    [3,1,'01:00'],[3,0,'19:40'],
  ];
  const payload = landing(game,goals,[{periodDescriptor:{number:4,periodType:'OT'},goals:[]},
    {periodDescriptor:{number:5,periodType:'SO'},goals:[{teamAbbrev:{default:'UTA'}}]}]);
  assert.deepEqual(regulationGoals(payload,game),[
    [1,1,70],[1,0,780],[1,0,780],[2,0,63],[2,1,180],[2,1,600],[2,1,780],[2,0,1200],[3,1,60],[3,0,1180],
  ]);
  const wrongTeam = structuredClone(payload);
  wrongTeam.awayTeam.abbrev = 'UTA';
  assert.equal(regulationGoals(wrongTeam,game),null);
  const wrongPeriods = structuredClone(payload);
  wrongPeriods.summary.scoring[0].goals.pop();
  assert.equal(regulationGoals(wrongPeriods,game),null);
  const reversed = structuredClone(payload);
  reversed.summary.scoring[1].goals.reverse();
  assert.equal(regulationGoals(reversed,game),null);
  const scoreless = {...game,score:[0,1],periods:[[0,0],[0,0],[0,0]]};
  assert.deepEqual(regulationGoals(landing(scoreless,[]),scoreless),[]);
  assert.equal(regulationGoals({...landing(scoreless,[]),summary:{}},scoreless),null);
});

test('逐場補資料每輪最多 24 場，只補合資格缺檔、續補較舊場次並保留已核對資料', async () => {
  const sample = verifiedHistoryGame(shootout,official);
  const rows = Array.from({length:30},(_,i) => ({...sample,id:i+1}));
  const history = {games:[...rows,{...sample,id:31,goals60:[]},{...sample,id:32,stage:3},{...sample,id:33,periods:null}]};
  const called = [];
  const loader = async game => {
    called.push(game.id);
    if (game.id >= 7) throw new Error('逾時');
    return [[1,0,1]];
  };
  const next = await backfillRegulationGoals(history,loader);
  assert.deepEqual(called,rows.slice(6).map(game => game.id).reverse());
  assert.deepEqual(next.games,history.games);
  const later = await backfillRegulationGoals(next,loader);
  assert.deepEqual(called.slice(24,30),[6,5,4,3,2,1]);
  assert.deepEqual(later.games[0].goals60,[[1,0,1]]);
  assert.deepEqual(later.games[30].goals60,[]);
  assert.equal(later.games[31].goals60,undefined);
  assert.equal(later.games[32].goals60,undefined);
  called.length = 0;
  await backfillRegulationGoals(later,loader);
  assert.ok(called.every(id => id >= 7 && id <= 30));
});

test('逐場補齊後重收終場鏡像，沿用相符的進球順序與缺漏的舊分節比分', async () => {
  const archived = {...verifiedHistoryGame(shootout,official),goals60:[[1,1,60]]};
  const input = {seasonStart:'2026-12-03',firstEastern:'2026-12-03',
    primaryGames:[{...shootout,periods:[]}],officialGames:[{...official,start:shootout.start}],
    previous:{seasonStart:'2026-12-03',games:[archived]},loadEspn:async () => [],loadOfficial:async () => null};
  const next = await collectSeasonHistory(input);
  assert.deepEqual(next.games[0].goals60,archived.goals60);
  assert.deepEqual(next.games[0].regulation,[5,5]);
  assert.deepEqual(next.games[0].periods,archived.periods);
  const corrected = await collectSeasonHistory({...input,primaryGames:[{...shootout,periods:[[1,1],[3,3],[1,1]]}]});
  assert.deepEqual(corrected.games[0].periods,[[1,1],[3,3],[1,1]]);
  assert.equal(corrected.games[0].goals60,undefined);
});

test('所有新盤口依正規節次計算，排除季後賽與開球後資料並凍結既有盤口快照', () => {
  const make = (periods,goals60,extra = {}) => {
    const regulation = [0,1].map(i => periods.reduce((total,row) => total+row[i],0));
    return {start:'2026-12-03T01:00:00Z',stage:2,teams,periods,regulation,score:regulation,goals60,...extra};
  };
  const games = [
    make([[2,0],[0,1],[0,0]],[[1,0,5],[1,0,20],[2,1,30]]),
    make([[0,0],[0,0],[0,0]],[],{score:[0,1],finish:'shootout'}),
    make([[1,0],[0,2],[1,0]],[[1,0,5],[2,1,10],[2,1,20],[3,0,9]],{score:[3,2],finish:'overtime'}),
    make([[0,1],[0,0],[3,1]],undefined,{teams:teams.toReversed()}),
  ];
  const game = {start:'2026-12-05T01:00:00Z',status:'scheduled',teams};
  const stamp = '2026-12-04T01:00:00Z';
  const history = {games:[...games,{...games[0],stage:3},{...games[2],start:stamp},{...games[0],start:game.start}]};
  const taiwan = {markets:{awayTotal:{line:2},homeTotal:{line:3.5},firstPeriodTotal:{line:1},total:{line:5.5}}};
  const result = hockeyMarketPregame(history,game,stamp,taiwan);
  assert.deepEqual(result.lines,{awayTotal:2,homeTotal:3.5,firstPeriodTotal:1});
  const [away,home] = result.teams;
  assert.deepEqual(away.goals,{count:3,first:{team:2,opponent:0,none:1},last:{team:1,opponent:1,none:1}});
  assert.deepEqual(home.venueGoals,{count:3,first:{team:0,opponent:2,none:1},last:{team:1,opponent:1,none:1}});
  assert.deepEqual(away.regulation.scored,[2,0,2,2]);
  assert.deepEqual(home.regulation.scored,[1,0,2,3]);
  assert.deepEqual(away.firstPeriod,{count:4,result:{wins:3,draws:1,losses:0},goalTotals:[2,0,1,1],combined:1});
  assert.deepEqual(away.highestPeriod,{count:4,results:{1:1,2:1,3:1,tied:1}});
  assert.equal(away.regulation.odd,2);
  assert.deepEqual(away.regulation.top,[['0 : 0',1],['2 : 1',1],['2 : 2',1]]);
  assert.deepEqual(hockeyMarketPregame(history,game,stamp,{...taiwan,availability:'recorded'}).lines,{});
  const expected = {...result,locked:true};
  assert.deepEqual(hockeyMarketPregame({games:[]},game,game.start,null,result),expected);
  assert.deepEqual(hockeyMarketPregame({games:[]},game,stamp,null,expected),expected);
  assert.deepEqual(hockeyMarketPregame(history,{...game,status:'live'},stamp,taiwan),{locked:true});
  assert.equal(hockeyMarketPregame(null,game,stamp,taiwan,result),result);
});
