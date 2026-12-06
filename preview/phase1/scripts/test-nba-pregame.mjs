import test from 'node:test';
import assert from 'node:assert/strict';
import { officialInjuries, officialTeamReport } from './sports.mjs';
import { nbaRest, nbaScheduleIndex, nbaScheduleMonths, nbaChanges, nbaLineup, officialNbaStarters, espnNbaStarters } from './nba-pregame.mjs';
import { freezePregame } from './build-phase1.mjs';

const game = (id, start, away = 'BOS', home = 'LAL', extra = {}) => ({id,espnId:id,start,away:{key:away},home:{key:home},status:'final',...extra});
const restFor = (target, ...prior) => nbaRest(target,nbaScheduleIndex([prior,[target]]),Date.parse(target.start),
  {from:'2026-10-01',seasonStart:'2026-10-01'});

test('休息看美東比賽日，跨月跨年，差距為零時省略', () => {
  const previous = game('1','2026-12-31T23:30:00Z'); // 美東 12/31，台北 01/01。
  const target = game('2','2027-01-01T05:30:00Z'); // 美東 01/01，台北也是 01/01。
  assert.deepEqual(restFor(target,previous),{teams:[{days:0,streak:2},{days:0,streak:2}]});
  const january = game('3','2027-01-03T03:00:00Z');
  assert.equal(restFor(january,previous).teams[0].days,1);
  assert.deepEqual(nbaScheduleMonths('2026-11-02','2027-01-03'),['2026-11','2026-12','2027-01']);
});

test('賽季首場省略休息，只有一方有上一場時不猜休息差，雙方有資料才算有號差距', () => {
  const target = game('3','2026-12-07T00:00:00Z');
  const boston = game('1','2026-12-06T00:00:00Z','BOS','ATL');
  const losAngeles = game('2','2026-12-04T00:00:00Z','LAL','GS');
  assert.equal(restFor(target),null);
  assert.deepEqual(restFor(target,boston),{teams:[{days:0,streak:2},null]});
  assert.equal(restFor(target,boston,losAngeles).difference,2);
});

test('四天三戰與五天四戰包含首尾，上一場主場會截斷連客，延賽不計', () => {
  const prev = [game('1','2026-11-30T23:00:00Z','MIA','BOS'),game('2','2026-12-01T23:00:00Z','BOS','ATL'),
    game('3','2026-12-02T23:00:00Z','BOS','MIA',{status:'postponed'}),game('4','2026-12-03T23:00:00Z','BOS','GS')];
  const target = game('5','2026-12-04T23:00:00Z');
  assert.deepEqual(restFor(target,...prev).teams[0],{days:0,threeInFour:true,fourInFive:true,streak:3});
  const after = game('6','2026-12-05T23:00:00Z');
  assert.deepEqual(restFor(after,...prev).teams[0],{days:1,streak:3});
  const neutral = game('7','2026-12-03T23:00:00Z','BOS','GS',{neutralSite:true,cupFinal:true});
  assert.deepEqual(restFor(target,...prev,neutral).teams[0],{days:0,threeInFour:true,fourInFive:true});
});

test('NBA 盃待定不計入休息，不從待定場次推測前一場', () => {
  const target = game('2','2026-12-06T22:00:00Z');
  const unknown = game('1','2026-12-05T22:00:00Z','BOS','TBD',
    {home:{key:'TBD',pending:true},timeValid:false,status:'scheduled'});
  assert.equal(restFor(unknown),null);
  assert.equal(restFor(target,game('0','2026-12-03T22:00:00Z','BOS','ATL'),unknown),null);
  const resolved = game('1','2026-12-05T22:00:00Z','BOS','ATL');
  assert.equal(restFor(target,unknown,resolved).teams[0].days,0);
});

const at = '2026-12-06T03:45:00Z';
const originalGame = game('10','2026-12-06T05:00:00Z','BOS','LAL',{status:'scheduled'});
const injury = (name,status) => ({name,status});
const injurySide = (value,source = 'NBA 官方傷兵報告',extra = {}) => ({injuries:{value,provenance:{source},...extra}});
const pre = (injuries,lineup = null) => ({locked:false,sides:[injuries,null],lineup});
const changes = (prior, current, last = [], stamp = at, fixture = originalGame) =>
  nbaChanges([{...fixture,pregame:current}], new Map([[fixture.id,prior]]),last,stamp);
const out = injury('球員甲','缺陣');
const questionable = injury('球員乙','出賽待定');

test('首次名單、來源空資料、來源互換都不發出異動', () => {
  const current = pre(injurySide([out]));
  assert.deepEqual(changes(null,current),[]);
  assert.deepEqual(changes(current,pre(null)),[]);
  assert.deepEqual(changes(current,pre(injurySide([]))),[]);
  assert.deepEqual(changes(current,pre(injurySide([questionable],'ESPN'))),[]);
  assert.deepEqual(changes(pre(injurySide([out],'ESPN')),pre(injurySide([],'ESPN'))),[]);
});

test('核對同一來源的新增、移除、升級與降級，完整空名單可明確移除傷兵', () => {
  const before = pre(injurySide([out,questionable,injury('球員丁','缺陣')]));
  const after = pre(injurySide([injury('球員乙','缺陣'),injury('球員丙','出賽待定')],undefined,{complete:true,available:['球員甲']}));
  const result = changes(before,after);
  assert.deepEqual(result.map(row => [row.player,row.from,row.to]),[
    ['球員甲','缺陣','可出賽'],['球員乙','出賽待定','缺陣'],['球員丁','缺陣',null],['球員丙',null,'出賽待定']]);
  assert.ok(result.every(row => row.team === 'BOS' && row.gameId === '10' && row.at === '2026-12-06T11:45:00.000+08:00'));
  assert.equal(changes(pre(injurySide([out])),pre(injurySide([],undefined,{complete:true})))[0].to,null);
  assert.equal(changes(pre(injurySide([out])),pre(injurySide([injury('球員甲','出賽待定')])))[0].to,'出賽待定');
});

test('先發換人保留更換雙方，同一次重跑不重複，超過 24 小時或開賽便移除', () => {
  const base = ['一','二','三','四'];
  const lineup = (names,confirmed = false) => ({teams:[{players:names,confirmed,provenance:{source:'NBA 官方'}},null]});
  const before = pre(null,lineup([...base,'五']));
  const confirmed = pre(null,lineup(['五',...base],true));
  const after = pre(null,lineup([...base,'六'],true));
  assert.deepEqual(changes(before,confirmed),[]);
  const result = changes(before,after);
  assert.deepEqual(result.map(row => [row.kind,row.from,row.to]),[['lineup',['五'],['六']]]);
  assert.deepEqual(changes(before,after,result,'2026-12-06T03:50:00Z'),result);
  assert.deepEqual(changes(after,after,result,at,{...originalGame,status:'live'}),[]);
  assert.deepEqual(changes(after,after,result,originalGame.start),[]);
  assert.deepEqual(changes(after,after,result,'2026-12-07T03:45:00Z',{...originalGame,start:'2026-12-07T05:00:00Z'}),[]);
});

test('NBA 先發依實際每隊五人切換預計與確認，開打後保存上次名單', () => {
  const playerNames = ['一','二','三','四','五'];
  const players = playerNames.map(playerName => ({playerName,position:'G',rosterStatus:'Active',lineupStatus:'Confirmed'}));
  const payload = {games:[{gameStatus:1,
    awayTeam:{teamAbbreviation:'BOS',players},homeTeam:{teamAbbreviation:'LAL',players:players.map(player => ({...player,lineupStatus:'Projected'}))}}]};
  const official = {data:officialNbaStarters(payload,originalGame),provenance:{source:'NBA 官方',updatedAt:at}};
  assert.deepEqual(official.data,[{players:playerNames,confirmed:true},{players:playerNames,confirmed:false}]);
  const boxscore = {header:{id:'10',competitions:[{status:{type:{state:'pre'}}}]},boxscore:{players:[{
    team:{abbreviation:'BOS'},statistics:[{athletes:playerNames.map(displayName => ({starter:true,athlete:{displayName}}))}]}]}};
  assert.deepEqual(espnNbaStarters(boxscore,originalGame),[{players:playerNames,confirmed:false},null]);
  const lineup = nbaLineup(null,official,null);
  assert.deepEqual(nbaLineup(lineup,null,null),lineup);
  assert.equal(nbaLineup(lineup,null,{data:espnNbaStarters(boxscore,originalGame),provenance:{source:'ESPN'}}).teams[0].confirmed,true);
  assert.deepEqual(freezePregame(originalGame,pre(null,lineup),{lineup:null},true).lineup,lineup);
  payload.games[0].gameStatus = 2;
  boxscore.header.competitions[0].status.type.state = 'in';
  assert.equal(officialNbaStarters(payload,originalGame),null);
  assert.equal(espnNbaStarters(boxscore,originalGame),null);
});

test('官方傷兵比對精確對戰，球員可出賽時保留明確狀態', () => {
  const report = officialInjuries(`Injury Report: 12/05/26 10:45 PM
12/06/2026   07:00 (ET)  LAL@BOS   Los Angeles Lakers   Smith, John     Available
                                    Boston Celtics       Doe, John       Out
12/07/2026   07:00 (ET)  GSW@BOS   Golden State Warriors Doe, Jack       Out`);
  const current = game('2','2026-12-07T00:00:00Z','LAL','BOS');
  assert.deepEqual(officialTeamReport(report,current.away,current).available,['John Smith']);
  assert.equal(officialTeamReport(report,current.home,{...current,away:{key:'GS'}}),null);
  assert.equal(report.publishedAt,'2026-12-06T03:45:00.000Z');
});
