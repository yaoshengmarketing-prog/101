import assert from 'node:assert/strict';
import test from 'node:test';
import { compareScores, hockeyRest, scopeScore, settleHockey, taiwanHockey, verifiedGoalie } from './hockey.mjs';
import preview from '../data/hockey.json' with {type:'json'};
import { day } from './sports.mjs';

const final = {status:'final',score:[4,3],hockey:{score:{regulation:[3,3],periods:[[1,0],[1,3],[1,0]]}}};
const regular = {scope:'regulation'};
const spread = {kind:'spread',line:0};

test('分盤的正規、指定節與含延長終場互不混用', () => {
  const three = {kind:'moneyline',options:['away','home','draw']};
  assert.equal(settleHockey(final,{...three,...regular}),'draw');
  assert.equal(settleHockey(final,{...three,scope:'includingExtra'}),'away');
  assert.equal(settleHockey(final,{...three,scope:2}),'home');
  assert.deepEqual(scopeScore({...final,score:[3,4]},'regulation'),[3,3]);
  assert.equal(scopeScore({...final,status:'live'},'includingExtra'),null);
  assert.equal(scopeScore({...final,score:[4,3],hockey:{}},'regulation'),null);
  assert.equal(scopeScore(final,6),null);
});

test('整數讓分三選項判和局，兩選項明定才退回', () => {
  const game = {...final,hockey:{score:{regulation:[3,1]}}};
  const selection = {...regular,...spread,line:2,tieRule:'refund'};
  assert.equal(settleHockey(game,{...selection,options:['away','home','draw']}),'draw');
  assert.equal(settleHockey(game,{...selection,options:['away','home']}),'push');
  assert.equal(settleHockey(game,{...selection,tieRule:null,options:['away','home']}),null);
  assert.equal(settleHockey(game,{...selection,line:2.25,options:['away','home']}),null);
});

test('大小剛好依選項和規則處理，射門決勝只取官方終場', () => {
  const options = ['over','under'];
  const total = {...regular,kind:'total',line:6,options};
  assert.equal(settleHockey(final,{...total,tieRule:'refund'}),'push');
  assert.equal(settleHockey(final,total),null);
  assert.equal(settleHockey(final,{...total,options:[...options,'exact']}),'exact');
  assert.equal(settleHockey(final,{...total,line:5.5}),'over');
  assert.equal(settleHockey({...final,hockey:{score:{...final.hockey.score,finish:'shootout'}}},{...total,scope:'includingExtra'}),'over');
});

test('比分允許免費備援，缺分留空，兩邊衝突不猜', () => {
  assert.deepEqual(compareScores(null,{score:[0,1]}),{score:[0,1],check:'single'});
  assert.deepEqual(compareScores({score:[0,1]},{score:[0,1]}),{score:[0,1],check:'verified'});
  assert.deepEqual(compareScores(null,null),{score:null,check:'missing'});
  assert.deepEqual(compareScores({score:[1,0]},{score:[0,1]}),{score:null,check:'conflict'});
});

test('跨午夜及跨時區用場館的開賽日，另算實際相隔時間', () => {
  const previous = {start:'2026-12-05T07:30:00Z',zone:'America/Los_Angeles'};
  const next = {start:'2026-12-06T00:30:00Z',zone:'America/New_York'};
  assert.deepEqual(hockeyRest(next,previous),{days:0,backToBack:true,hours:17});
  assert.deepEqual(hockeyRest({...next,start:'2026-12-07T00:30:00Z'},previous),{days:1,backToBack:false,hours:41});
  assert.equal(hockeyRest({...next,zone:'Asia/Invalid'},previous),null);
  assert.equal(hockeyRest(previous,next),null);
});

test('先發門將候選有錯隊隊碼、錯名或錯隊證據就隱藏', () => {
  const team = {id:17,key:'COL'};
  const candidate = {athlete:{id:'5622',team:{id:'17'},displayName:'Scott Wedgewood'},status:{type:'confirmed'}};
  const independent = {team:'COL',name:'Scott Wedgewood',confirmed:true};
  assert.deepEqual(verifiedGoalie(candidate,team,independent),{name:'Scott Wedgewood',confirmed:true});
  assert.equal(verifiedGoalie({...candidate,athlete:{...candidate.athlete,team:{id:'13'}}},team,independent),null);
  assert.equal(verifiedGoalie(candidate,team,{...independent,team:'NYR'}),null);
  assert.equal(verifiedGoalie(candidate,team,{...independent,name:'Joonas Korpisalo'}),null);
  assert.equal(verifiedGoalie({...candidate,status:{type:'expected'}},team,independent).confirmed,false);
});

test('運彩停開保留已核的編號與線位，歷史快照只標先前記錄', () => {
  const page = '<h3>大小分</h3><table><tr><th>盤口</th><td>6.5</td><td>6.5</td></tr></table>';
  const coupon = {listcode:'4414',istradable:false,markets:[
    {externalreference:'18/total=6.5',ismainline:true,istradable:false,selections:[]}
  ]};
  assert.equal(taiwanHockey(coupon,page,'2026-12-06T03:47:58Z').availability,'closed');
  assert.equal(taiwanHockey(coupon,page,'2026-12-06T03:47:58Z').markets.total.line,6.5);
  assert.equal(taiwanHockey({...coupon,istradable:true},page,'2026-12-06T03:47:58Z',true).availability,'recorded');
});

test('交付快照只有台北兩日，兩隊中文且未開賽比分留空', () => {
  assert.equal(preview.games.length,18);
  assert.equal(new Set(preview.games.map(game => game.id)).size,18);
  for (const game of preview.games) {
    assert.ok([preview.date,preview.tomorrow].includes(day(game.start)));
    assert.match(game.away.name,/^[\p{Script=Han}]+$/u);
    assert.match(game.home.name,/^[\p{Script=Han}]+$/u);
    if (game.status === 'scheduled') assert.equal(game.score,null);
  }
  const sample = preview.games.find(game => game.id === 'nhl-2026020470');
  assert.deepEqual(sample.score,[4,3]);
  assert.deepEqual(sample.hockey.score.regulation,[3,3]);
  assert.deepEqual(sample.hockey.goalie.map(({saves,shots}) => [saves,shots]),[[15,18],[35,39]]);
});
