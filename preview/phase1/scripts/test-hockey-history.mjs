import assert from 'node:assert/strict';
import test from 'node:test';
import { collectSeasonHistory, hockeyForm, verifiedHistoryGame } from './hockey-history.mjs';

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
