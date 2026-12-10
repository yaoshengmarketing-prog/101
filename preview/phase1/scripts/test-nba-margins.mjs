import test from 'node:test';
import assert from 'node:assert/strict';
import '../assets/nba-tabs.js';
import { freezePregame } from './build-phase1.mjs';
import { captureNbaMargins } from './nba-margins.mjs';

const stamp = '2026-12-07T16:05:00Z';
const start = '2026-12-08T00:00:00Z';
const seasonOf = () => 2026;
const names = ['國王','金塊'];
const fixture = (overrides = {}) => ({start,status:'scheduled',away:{key:'SAC'},home:{key:'DEN'},
  pregame:{locked:false},...overrides});
const row = (index,periods,teams=['SAC','DEN']) => ({
  start:new Date(Date.UTC(2026,11,1,0,index)).toISOString(),day:'2026-12-01',periods,teams,
});
const from = rows => ({schema:1,updatedAt:stamp,players:{},games:Object.fromEntries(rows.map((game,i) => [i,game]))});
const capture = (games, archive, now = stamp) => captureNbaMargins(games,now,seasonOf,async () => archive);
const panels = (game, archive) => globalThis.Phase1NbaTabs.content(game,archive,{},{},names).periods;
const block = (html,key) => html.match(new RegExp(`nba-market-${key}[^>]*>([\\s\\S]*?)</section>`))?.[1] ?? '';

test('單節只用該節比分及歷史實際主客，正負 2 分與平手歸其他，延長賽排除', async () => {
  const rows = [row(0,[[30,30,30,30,13],[33,27,32,28,9]],['SAC','DET']),
    row(1,[[30,30,30,31],[28,33,27,31]],['CHI','SAC']),
    row(2,[[30,30,30,30],[30,32,27,29]],['DEN','PHX'])];
  const game = fixture();
  await capture([game],from(rows));
  const [kings,nuggets] = game.pregame.nbaMargins.teams;
  assert.equal(kings.sample,2);
  assert.deepEqual(kings.quarters,[[1,0,1],[1,1,0],[0,1,1],[0,0,2]]);
  assert.equal(nuggets.sample,1);
  assert.deepEqual(nuggets.quarters,[[0,0,1],[0,0,1],[0,1,0],[0,0,1]]);
});

test('全場主客各六檔的場數涵蓋各級距上下界，延長分數計入，近 10 場獨立取樣', async () => {
  const limits = [1,5,6,10,11,15,16,20,21,25,26,48];
  const rows = [...limits,...limits.map(n => -n)].map((n,i) => row(i,[[50,25,25,25],[50+n,25,25,25]]));
  rows.push(row(30,[[25,25,25,25,4],[25,25,25,25,10]],['SAC','DET']));
  rows.push(row(31,[[25,25,25,25],[25,25,25,25]]));
  const game = fixture();
  await capture([game],from(rows));
  const [kings,nuggets] = game.pregame.nbaMargins.teams;
  assert.deepEqual(kings.full,{sample:25,home:[2,3,2,2,2,2],away:[2,2,2,2,2,2]});
  assert.deepEqual(nuggets.full,{sample:24,home:[2,2,2,2,2,2],away:[2,2,2,2,2,2]});
  assert.deepEqual(kings.recent,{sample:9,home:[0,1,0,0,0,0],away:[0,0,2,2,2,2]});
});

test('只儲存未開賽且未鎖定的場次，缺檔沿用前一份，開賽後補歷史也維持同一快照', async () => {
  const row1 = row(0,[[30,30,30,30],[25,30,30,30]]);
  const archive = from([row1,{...row1,start:stamp},{...row1,start}]);
  const game = fixture(), live = fixture({status:'live'}), old = fixture({start:stamp});
  const locked = fixture({pregame:{locked:true}}), noTime = fixture({timeValid:false});
  let loads = 0;
  await captureNbaMargins([game,live,old,locked,noTime],stamp,seasonOf,async () => { loads++; return archive; });
  assert.equal(loads,1);
  assert.deepEqual(game.pregame.nbaMargins.teams.map(team => team.sample),[1,1]);
  for (const skipped of [live,old,locked,noTime]) assert.equal(skipped.pregame.nbaMargins,undefined);

  const saved = structuredClone(game.pregame.nbaMargins);
  const next = fixture({pregame:freezePregame(game,game.pregame,{})});
  await capture([next],null);
  assert.deepEqual(next.pregame.nbaMargins,saved);
  next.pregame = freezePregame(next,next.pregame,{},true);
  await capture([next],from([row1,row1]),start);
  assert.deepEqual(next.pregame.nbaMargins,saved);
  assert.equal(panels(next),panels(game));
});

test('兩個盤口有繁體標題及每欄欄名，低樣本各自顯示累積中，無資料商或線位字樣', async () => {
  const rows = Array.from({length:10},(_,i) => ({...row(i,[[27,28,34,28],[32,29,31,35]],i < 7 ? ['SAC','DEN'] : ['DET','DEN']),
    race:[null,null,null],teamShots:[null,null],parity:[0,0,0,0],totals:[[117,55,62],[127,61,66]]}));
  const archive = from(rows);
  const game = fixture();
  await capture([game],archive);
  const html = panels(game,archive);
  const quarter = block(html,'quarter-margin'), full = block(html,'full-margin');
  assert.match(quarter,/<h2>單節勝分差<\/h2>/);
  assert.match(quarter,/<h3>國王<\/h3><p>累積中（7 場）<\/p><\/div>/);
  assert.match(quarter,/<th scope="col">節次<\/th><th scope="col">主勝>2分<\/th><th scope="col">客勝>2分<\/th><th scope="col">其他<\/th>/);
  assert.match(quarter,/<th scope="row">第4節<\/th><td>10<\/td><td>0<\/td><td>0<\/td>/);
  assert.doesNotMatch(quarter,/12\/08 00:05 更新/);
  assert.match(full,/<h2>勝分差<\/h2>/);
  assert.match(full,/<h3>國王<\/h3><p>累積中（7 場）<\/p><\/div>/);
  assert.match(full,/<th scope="col">分差（分）<\/th><th scope="col">主勝（場）<\/th><th scope="col">客勝（場）<\/th>/);
  assert.match(full,/<th scope="row">&gt;25<\/th><td>0<\/td><td>0<\/td>/);
  assert.match(full,/含延長的終場比分/);
  assert.doesNotMatch(quarter+full,/ESPN|CBS|來源|本場門檻|贏錢|獲利|優勢|穩賺|必勝/i);
  assert.doesNotMatch(block(html,'margins'),/<th scope="col">終場/);
  assert.match(block(panels(fixture(),archive),'margins'),/<th scope="col">終場/);
  const eight = fixture();
  await capture([eight],from([...rows,{...rows[0],start:row(11).start}]));
  assert.match(block(panels(eight),'quarter-margin'),/<h3>國王<\/h3><p>共 8 場<\/p><table/);
  assert.match(block(panels(eight),'full-margin'),/<h3>國王<\/h3><p>累積中（8 場）<\/p>/);
});
