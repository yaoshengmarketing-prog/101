import test from 'node:test';
import assert from 'node:assert/strict';
import {footballCornerAnalysis} from './football-pregame.mjs';
import {writeFootballCornerPreviews} from './football-corner-preview.mjs';
import {readCornerJson,writeCornerJson} from './football-corners.mjs';
import {commitPlan} from './build-phase1.mjs';
import {fixtureDirectory} from './fixtures/football-corners.mjs';
import '../assets/detail.js';

const teams = ['359','370'];
const game = {id:'100',start:'2026-12-08T14:00:00Z',status:'scheduled',home:{id:teams[0]},away:{id:teams[1]}};
const asOf = '2026-12-07T07:00:00Z';
const head = {start:game.start,teams,league:'eng.1'};
const base = {archive:{season:2026,updatedAt:asOf,matches:{}},history:{},asOf,lines:{season:2026,updatedAt:asOf,
  matches:{[game.id]:{...head,observedAt:asOf,full:{total:9,spread:-1},half:{total:4.5,spread:0.5}}}}};
for (let i = 0; i < 7; i++) {
  const start = i === 6 ? game.start : `2026-12-0${i + 1}T09:00:00Z`;
  const endedAt = i === 5 ? '2026-12-08T15:00:00Z' : start.replace(/T\d\d:/,'T16:');
  const eventId = i === 4 ? game.id : String(101 + i);
  const matchTeams = i < 4 || i === 6 ? teams : [teams[0],'360'];
  const key = 'eng.1/' + eventId;
  base.history[key] = {start,endedAt,teams:matchTeams,score:[1,1]};
  base.archive.matches[key] = {eventId,league:'eng.1',start,endedAt,teams:matchTeams,
    full:[5,4],half:i > 1 ? null : [2,1],observedAt:asOf};
}
const bonus = {eventId:'109',league:'eng.1',start:'2026-11-30T15:00:00Z',endedAt:'2026-11-30T17:00:00Z',
  teams:['359','360'],full:[4,4],half:null,observedAt:asOf};
base.archive.matches['eng.1/109'] = bonus;
base.history['eng.1/109'] = {...bonus,score:[1,0]};
const render = model => globalThis.Phase1Detail.footballCorners(model,{id:'corners-100',names:['阿森納','富勒姆']});
const analyse = input => footballCornerAnalysis(game,'eng.1',input ?? base);
const visible = html => html.replace(/<[^>]+>/g,' ').replace(/&[a-z]+;/gi,' ').replace(/\s+/g,' ');

test('賽前切點排除本場、開踢之後才完賽及時間與身分不符的資料', () => {
  const result = analyse();
  assert.equal(result.sides[0].totals[0],5);
  assert.equal(result.sides[1].totals[0],4);
  assert.equal(result.sides[0].fullTotal,undefined);
  assert.equal(result.sides[0].fullSpread,undefined);
  assert.equal(result.sides[0].half[0],2);
  assert.equal(result.baseline[0],5);
});

test('角球區只顯示中文、兩種盤別、固定分數對照與比例分母和原生摺疊', () => {
  const html = render(analyse());
  const words = visible(html);
  assert.match(words,/運彩盤 本場角球線尚未收錄/);
  assert.match(words,/國際盤 時段 角球大小 角球讓分 全場 9 個 主隊讓 1 個 上半場 4\.5 個 主隊受讓 0\.5 個/);
  assert.doesNotMatch(words,/等於 9 個|等於 4\.5 個|回看|本場指定數量/);
  assert.match(words,/80%（4／5 場）/);
  assert.match(words,/累積中/);
  assert.doesNotMatch(words,/累積中（4 場）/);
  assert.match(words,/角球次數以紀錄為準，少數場次可能與官方略有出入/);
  assert.doesNotMatch(words,/[A-Za-z]|贏|穩|賺|必勝|優勢|獲利|推薦下注|值博|穩膽|資料來源/);
  assert.match(html,/<th scope="col" data-pa-side="home">阿森納<\/th><th scope="col">項目<\/th><th scope="col" data-pa-side="away">富勒姆<\/th>/);
  const awayFirst = globalThis.Phase1Detail.footballCorners(analyse(),
    {id:'corners-100',names:['富勒姆','阿森納'],awayFirst:true});
  assert.match(visible(awayFirst),/隊伍 樣本範圍 自己拿到 被對手拿到 兩邊合計 富勒姆（客） 客場 累積中 累積中 累積中 阿森納（主） 主場 5 場 4\.80 個/);
  assert.match(visible(awayFirst),/富勒姆（客） 項目 阿森納（主）/);
  assert.equal((html.match(/<details /g) ?? []).length,5);
});

test('國際盤未有賽前線使用固定缺線文字，無角球資料時整區顯示累積中', () => {
  const later = structuredClone(base);
  later.lines.matches[game.id].observedAt = game.start;
  assert.match(visible(render(analyse(later))),/國際盤 本場角球線尚未收錄/);
  assert.match(visible(render(analyse({history:{},asOf}))),/角球 角球資料累積中/);
});

test('賽前快照寫入既有日期目錄，檔內容不變時提交計畫為 none', async t => {
  const dataDir = await fixtureDirectory(t,base.history);
  const baselineDir = await fixtureDirectory(t,base.history);
  const now = new Date(asOf);
  for (const dir of [dataDir,baselineDir]) {
    await writeCornerJson(dir,['today.json'],{date:'2026-12-07',leagues:[{id:'eng.1',sport:'football',games:[game]}]});
    await writeCornerJson(dir,['football-corners','2026.json'],base.archive);
  }
  assert.equal(await writeFootballCornerPreviews({dataDir,now}),1);
  await writeFootballCornerPreviews({dataDir:baselineDir,now});
  const saved = await readCornerJson(dataDir,'football-preview','2026-12-07.json');
  assert.equal(saved.cornersOnly,true);
  assert.deepEqual(saved.leagues,[]);
  assert.equal(saved.corners['eng.1/100'].sides[0].totals[0],5);
  assert.equal(await writeFootballCornerPreviews({dataDir,now}),0);
  assert.equal(await commitPlan({dataDir,baselineDir,now}),'none');
  await writeCornerJson(dataDir,['status.json'],{footballCorners:{audit:{attemptedAt:asOf}}});
  assert.equal(await commitPlan({dataDir,baselineDir,now}),'heartbeat');
  await writeCornerJson(dataDir,['football-corner-lines','2026.json'],base.lines);
  assert.equal(await commitPlan({dataDir,baselineDir,now}),'full');
});
