import test from 'node:test';
import assert from 'node:assert/strict';
import { nflMarketForm, nflMarketWeek, nflMarketWeekUrl } from './nfl-market-form.mjs';

const game = {
  id:'1', status:'final', start:'2026-11-29T19:00:00Z', endedAt:'2026-11-29T22:00:00Z',
  away:{key:'NYJ'}, home:{key:'MIA'}, score:[23,12], nflPeriod:4,
  nflPeriods:{quarters:[[3,0],[14,3],[0,3],[6,6]],overtime:null},
};
const kickoff = '2026-12-07T01:00:00Z';

test('美式足球盤口歷史按本隊方向取首節、上半場與終場，重複賽事只取一次', () => {
  assert.deepEqual(nflMarketForm([game,game],'NYJ',kickoff),[{first:[3,0],half:[17,3],points:23}]);
  assert.deepEqual(nflMarketForm([game],'MIA',kickoff),[{first:[0,3],half:[3,17],points:12}]);
  assert.deepEqual(nflMarketForm([game],'MIA',game.endedAt),[]);
  assert.deepEqual(nflMarketForm([game],'DET',kickoff),[]);
});

test('終場必須與各節加總一致，延長分數只進終場得分', () => {
  const extra = {...game,score:[29,12],nflPeriod:5,nflPeriods:{...game.nflPeriods,overtime:[6,0]}};
  assert.deepEqual(nflMarketForm([extra],'NYJ',kickoff),[{first:[3,0],half:[17,3],points:29}]);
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
