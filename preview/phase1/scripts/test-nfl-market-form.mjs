import test from 'node:test';
import assert from 'node:assert/strict';
import { nflMarketForm, nflMarketWeek, nflMarketWeekUrl, nflTouchdownCandidates, nflTouchdownForm,
  nflTouchdownSummary, updateNflTouchdowns } from './nfl-market-form.mjs';

const game = {
  id:'1', status:'final', start:'2026-11-29T19:00:00Z', endedAt:'2026-11-29T22:00:00Z',
  away:{key:'NYJ'}, home:{key:'MIA'}, score:[23,12], nflPeriod:4,
  nflPeriods:{quarters:[[3,0],[14,3],[0,3],[6,6]],overtime:null},
};
const kickoff = '2026-12-07T01:00:00Z';

test('美式足球盤口歷史按本隊方向取首節、上半場與終場，重複賽事只取一次', () => {
  assert.deepEqual(nflMarketForm([game,game],'NYJ',kickoff),[{first:[3,0],half:[17,3],points:23,allowed:12}]);
  assert.deepEqual(nflMarketForm([game],'MIA',kickoff),[{first:[0,3],half:[3,17],points:12,allowed:23}]);
  assert.deepEqual(nflMarketForm([game],'MIA',game.endedAt),[]);
  assert.deepEqual(nflMarketForm([game],'DET',kickoff),[]);
});

test('終場必須與各節加總一致，延長分數只進終場得分', () => {
  const extra = {...game,score:[29,12],nflPeriod:5,nflPeriods:{...game.nflPeriods,overtime:[6,0]}};
  assert.deepEqual(nflMarketForm([extra],'NYJ',kickoff),[{first:[3,0],half:[17,3],points:29,allowed:12}]);
  assert.deepEqual(nflMarketForm([{...extra,nflPeriods:game.nflPeriods}],'NYJ',kickoff),[]);
  assert.deepEqual(nflMarketForm([{...extra,score:[23,12]}],'NYJ',kickoff),[]);
  assert.deepEqual(nflMarketForm([{...game,nflPeriods:{quarters:[[null,0],...game.nflPeriods.quarters.slice(1)]}}],'NYJ',kickoff),[]);
});

test('週賽程查詢帶賽季與例行賽週次，回應對不上就不採用', () => {
  assert.match(nflMarketWeekUrl(2026,12),/dates=2026&seasontype=2&week=12/);
  const week = {events:[],season:{type:2,year:2026},week:{number:12}};
  assert.deepEqual(nflMarketWeek(week,{sport:'nfl'},2026,12),[]);
  assert.throws(() => nflMarketWeek(week,{sport:'nfl'},2025,12),/週次不符/);
  assert.throws(() => nflMarketWeek(week,{sport:'nfl'},2026,13),/週次不符/);
});

test('達陣按得分隊伍計數，含延長、排除加分與射門，並驗證單場比分完整', () => {
  const completed = {...game,espnId:'1',score:[17,9],away:{id:'10'},home:{id:'11'}};
  const play = (name,id,awayScore,homeScore,period = 4) =>
    ({scoringType:{name},team:{id},awayScore,homeScore,period:{number:period}});
  const summary = {header:{id:'1',season:{type:2},competitions:[{
    status:{type:{name:'STATUS_FINAL'}},competitors:[{homeAway:'home',team:{id:'11'},score:'9'},
      {homeAway:'away',team:{id:'10'},score:'17'}],
  }]},scoringPlays:[
    play('field-goal','11',0,3), play('touchdown','10',6,3), play('pat','10',7,3),
    play('touchdown','11',7,9), play('defensive-two-point-conversion','10',9,9),
    play('touchdown','10',15,9,5), play('two-point-conversion','10',17,9,5),
  ]};
  assert.deepEqual(nflTouchdownSummary(summary,completed),{score:[17,9],touchdowns:[2,1]});
  assert.throws(() => nflTouchdownSummary({...summary,scoringPlays:[]},completed),/比分加總不符/);
  assert.throws(() => nflTouchdownSummary({...summary,scoringPlays:summary.scoringPlays.slice(1)},completed),/得分順序不符/);
  assert.throws(() => nflTouchdownSummary(summary,{...completed,score:[12,3]}),/終場資料不符/);
  assert.throws(() => nflTouchdownSummary({...summary,header:{...summary.header,season:{type:3}}},completed),/終場資料不符/);
});

test('達陣歷史與既有盤口共用完賽條件，但有完整達陣明細即可獨立計算', () => {
  const prior = {...game,espnId:'100',nflPeriods:null};
  const history = [prior,prior,{...prior,id:'2',start:kickoff},
    {...prior,id:'3',endedAt:kickoff},{...prior,id:'4',status:'live'}];
  const next = {...game,start:kickoff};
  const cache = {'100':{score:game.score,touchdowns:[3,1]}};
  assert.deepEqual(nflTouchdownCandidates(history,next),[prior,prior]);
  assert.deepEqual(nflTouchdownForm(history,'NYJ',kickoff,cache),[[3,1]]);
  assert.deepEqual(nflTouchdownForm(history,'MIA',kickoff,cache),[[1,3]]);
  assert.deepEqual(nflTouchdownForm(history,'NYJ',kickoff,{'100':{...cache['100'],score:[24,12]}}),[]);
  assert.deepEqual(nflMarketForm(history,'NYJ',kickoff),[]);
});

test('達陣快取每輪最多補 24 個不同場次，保留舊資料並重試缺漏', async () => {
  const history = Array.from({length:29},(_,index) => ({...game,espnId:String(index+1),
    start:new Date(Date.UTC(2026,10,index+1)).toISOString()}));
  const record = {score:game.score,touchdowns:[3,1]};
  const requests = [];
  const cache = await updateNflTouchdowns({'29':record},[...history,...history],async row => {
    requests.push(row.espnId);
    return row.espnId === '27' ? null : record;
  });
  assert.equal(requests.length,24);
  assert.equal(requests[0],'28');
  assert.deepEqual(cache['29'],record);
  assert.equal(cache['27'],undefined);
  assert.equal(Object.keys(cache).length,24);
  const updated = await updateNflTouchdowns(cache,history,async () => record);
  assert.equal(Object.keys(updated).length,29);
  assert.deepEqual(await updateNflTouchdowns(updated,history,() => assert.fail('已驗證快取不再抓取')),updated);
});
