import assert from 'node:assert/strict';
import test from 'node:test';
import {collectSeasonHistory,repairHockeyHistory} from './hockey-history.mjs';
import {espnHockey,leagueHockey} from './hockey.mjs';

// Same teams, Eastern date, final and period scores, but the published kickoff times differ by one hour.
// NHL game 2026020624 / ESPN event 401893017, Dec 28, 2026.
const seasonStart = '2026-09-29';
const primary = {id:'401893017',start:'2026-12-29T01:00:00.000Z',teams:['SJS','WPG'],
  season:2026,stage:2,status:'final',finish:'regulation',score:[5,0],periods:[[3,0],[2,0],[0,0]]};
const official = {id:2026020624,start:'2026-12-29T00:00:00.000Z',teams:['SJS','WPG'],
  season:20262027,stage:2,status:'final',finish:'regulation',score:[5,0],zone:'America/Winnipeg'};
const repair = (espn = [primary], nhl = [official], history = null, start = seasonStart) =>
  repairHockeyHistory(history,espn,nhl,start);

test('補回同日開球時間相差整一小時但雙方完整核對的單一 NHL 常規賽', () => {
  const result = repair();
  assert.deepEqual(result.backfilled,['2026020624']);
  assert.deepEqual(result.corrected,[]);
  assert.deepEqual(result.history.games,[{id:2026020624,start:primary.start,teams:['SJS','WPG'],
    score:[5,0],finish:'regulation',zone:'America/Winnipeg',stage:2,regulation:[5,0],
    periods:[[3,0],[2,0],[0,0]]}]);
  assert.equal(official.start,'2026-12-29T00:00:00.000Z');
  assert.deepEqual(repair([primary],[official],result.history).backfilled,[]);
  assert.equal(repair([primary],[official],result.history).history.games.length,1);
});

test('一小時擴窗保持拒絕方向、日期、球季、狀態、節次、比分或候選不一致', () => {
  const rejected = [
    [[primary],[{...official,start:'2026-12-28T23:59:00.000Z'}]], // 61 minutes
    [[primary],[{...official,start:'2026-12-28T04:00:00.000Z'}]], // different Eastern day
    [[primary],[{...official,teams:['WPG','SJS']}]],
    [[primary],[{...official,score:[4,0]}]],
    [[primary],[{...official,stage:3}]],
    [[primary],[{...official,finish:'overtime'}]],
    [[primary],[{...official,status:'live'}]],
    [[primary],[{...official,season:20252026}]],
    [[primary],[{...official,season:undefined}]],
    [[{...primary,season:undefined}],[official]],
    [[{...primary,stage:3}],[{...official,stage:3}]],
    [[{...primary,periods:[[3,0],[1,0],[0,0]]}],[official]],
    [[{...primary,periods:null}],[official]],
    [[{...primary,periods:[[4,0],[2,0],[-1,0]]}],[official]],
    [[primary,{...primary,id:'401893018',start:'2026-12-29T04:00:00.000Z'}],[official]],
    [[primary],[official,{...official,id:2026029998,start:'2026-12-29T03:00:00.000Z'}]],
    [[primary],[official,{...official,id:2026029999}]],
  ];
  for (const [espn,nhl] of rejected) {
    const result = repair(espn,nhl);
    assert.deepEqual(result.backfilled,[],JSON.stringify({espn,nhl}));
    assert.equal(result.history,null);
  }
  assert.deepEqual(repair([primary],[official],null,'2025-09-29').backfilled,[]);
});

test('原本精確或半小時內的核對維持不變', () => {
  const previousPrimary = {...primary,season:undefined};
  assert.deepEqual(repair([previousPrimary],[{...official,start:primary.start}]).backfilled,['2026020624']);
  assert.deepEqual(repair([previousPrimary],[{...official,start:'2026-12-29T00:30:00.000Z'}]).backfilled,['2026020624']);
  const pair = [{...official,start:'2026-12-29T00:30:00.000Z'},
    {...official,id:2026029999,start:'2026-12-29T01:15:00.000Z'}];
  assert.deepEqual(repair([previousPrimary],pair).backfilled,[]);
  assert.deepEqual(repair([previousPrimary],[{...official,start:primary.start,score:[4,0]}]).backfilled,[]);
});


// Real-source-shaped input proves that the ordinary ESPN collector, not only
// scoreboardResults, supplies the explicit season required by the guard.
const rawEspn = {id:primary.id,date:primary.start,season:{type:2,year:2027},competitions:[{
  date:primary.start,status:{type:{name:'STATUS_FINAL',completed:true,shortDetail:'Final'}},
  competitors:[{homeAway:'away',team:{id:'18',abbreviation:'SJ'},score:'5',
    linescores:[3,2,0].map((value,i) => ({period:i+1,value}))},
  {homeAway:'home',team:{id:'28',abbreviation:'WPG'},score:'0',
    linescores:[0,0,0].map((value,i) => ({period:i+1,value}))}]
}]};
const rawNhl = {id:official.id,startTimeUTC:official.start,season:official.season,gameState:'OFF',
  gameType:2,venueTimezone:official.zone,awayTeam:{abbrev:'SJS',score:5},
  homeTeam:{abbrev:'WPG',score:0},gameOutcome:{lastPeriodType:'REG'}};
const parsedEspn = espnHockey({events:[rawEspn]});
const parsedNhl = leagueHockey({gameWeek:[{date:'2026-12-28',games:[rawNhl]}]});

test('歷史日期回補經過兩來源解析；同一官方觀測重疊不重複入庫', async () => {
  const args = {seasonStart,firstEastern:'2026-12-29',
    previous:{seasonStart,checked:Array.from({length:90},(_,i) =>
      new Date(Date.parse(seasonStart)+i*86400000).toISOString().slice(0,10)),games:[]},
    primaryGames:[],officialGames:parsedNhl,
    loadEspn:async dates => dates.map(date => ({data:date === '2026-12-28' ? parsedEspn : []})),
    loadOfficial:async () => ({data:{dates:['2026-12-28'],games:parsedNhl}})};
  assert.equal(parsedEspn[0].season,2026);
  const recovered = await collectSeasonHistory(args);
  assert.equal(recovered.games.length,1);
  assert.equal(recovered.games[0].id,official.id);
  assert.ok(recovered.checked.includes('2026-12-28'));
  const ambiguous = await collectSeasonHistory({...args,officialGames:[...parsedNhl,{...parsedNhl[0],id:2026029999}]});
  assert.equal(ambiguous.games.length,0);
  assert.ok(!ambiguous.checked.includes('2026-12-28'));
});

test('當期賽程獨立建置的同場資料也補進歷史；缺球季或球季錯誤照舊拒絕', async () => {
  const args = {seasonStart,firstEastern:seasonStart,primaryGames:parsedEspn,officialGames:parsedNhl,
    loadEspn:async () => [],loadOfficial:async () => null};
  const current = await collectSeasonHistory(args);
  assert.deepEqual(current.games.map(row => row.id),[official.id]);
  const duplicate = await collectSeasonHistory({...args,previous:current});
  assert.equal(duplicate.games.length,1);
  for (const season of [{type:2},{type:2,year:2026},{type:2,year:'unknown'}]) {
    const games = espnHockey({events:[{...rawEspn,season}]});
    assert.equal((await collectSeasonHistory({...args,primaryGames:games})).games.length,0);
  }
  const differing = {...parsedNhl[0],score:[4,0]};
  assert.equal((await collectSeasonHistory({...args,officialGames:[...parsedNhl,differing]})).games.length,0);
});
