import test from 'node:test';
import assert from 'node:assert/strict';
import {freezePregame} from './build-phase1.mjs';
import {captureNbaCardNotes, meetingRecord, nbaMeetings} from './nba-meetings.mjs';

const kickoff = '2026-12-08T12:00Z';
const teams = ['SAC','DEN'];
const row = (start,extra = {}) => ({start,teams,totals:[[110],[100]],...extra});
const first = row('2026-12-06T20:00Z');
const second = row('2026-12-08T00:00Z',{teams:teams.toReversed(),endedAt:'2026-12-08T02:00Z'});
const games = {
  second,first,
  current:row('2026-12-07T16:00Z'),
  later:row('2026-12-08T13:00Z'),
  overlap:row('2026-12-08T11:30Z',{endedAt:'2026-12-08T13:00Z'}),
  atKickoff:row(kickoff),
  endsAtKickoff:row('2026-12-08T10:00Z',{endedAt:kickoff}),
  live:row('2026-12-08T08:00Z',{status:'live'}),
  noScore:row('2026-12-08T08:00Z',{totals:[[110],[]]}),
  badScore:row('2026-12-08T08:00Z',{totals:[[110],[-1]]}),
  unrelated:row('2026-12-08T08:00Z',{teams:['SAC','PHX']}),
};

test('交手依日期排序，按當時主客比分算勝負並排除未完賽與本場', () => {
  const rows = nbaMeetings(games,...teams,kickoff,{excludeId:'current'});
  assert.deepEqual(rows,[
    {id:'first',start:first.start,teams,score:[110,100]},
    {id:'second',start:second.start,teams:teams.toReversed(),score:[110,100]},
  ]);
  assert.deepEqual(meetingRecord(rows,'SAC'),{wins:1,losses:1});
  assert.deepEqual(meetingRecord([rows[1]],'DEN'),{wins:1,losses:0});
  assert.deepEqual(nbaMeetings(games,...teams,kickoff,{excludeId:'current',asOf:'2026-12-08T01:00Z'}),rows.slice(0,1));
  assert.deepEqual(nbaMeetings(games,'BOS','NY',kickoff),[]);
});

const out = name => ({name,status:'缺陣'});
const injuries = value => ({injuries:{value}});
const fixture = (extra = {}) => ({
  id:'current',start:kickoff,status:'final',away:{key:'SAC'},home:{key:'DEN'},
  pregame:{locked:true,sides:[injuries([out('Short'),out('No Minutes'),out('Medium'),out('Long'),
    out('English Only'),{name:'Doubt',status:'出賽待定'}]),null]},...extra
});
const archive = {
  players:{1:'Short',2:'Long',3:'Medium',4:'No Minutes',5:'English Only',6:'Doubt'},
  games:{...games,first:{...first,box:{players:[{1:['24:00'],2:['40:00'],3:['32:00'],5:['8'],6:['45']},null]}},
    second:{...second,box:{players:[null,{2:['20']}]}}},
};
const translations = {1:'甲',2:'乙',3:'丙',4:'丁',6:'戊'};
const capture = (fixtures,stored = archive) =>
  captureNbaCardNotes(fixtures,() => 2026,async () => stored,async () => translations,kickoff);

test('完賽也補卡片重點，缺陣球員按實際出賽場均分鐘排序取前兩位',async () => {
  const finished = fixture();
  const scheduled = fixture({status:'scheduled',pregame:{locked:false,sides:[null,injuries([])]}});
  const live = fixture({status:'live',pregame:{locked:true,sides:[
    injuries([{name:'辛',status:'缺陣'},{name:'庚',status:'缺陣'},out('Short')]),null
  ]}});
  await capture([finished,scheduled,live]);
  const {nbaMeetings:meetings,nbaOut} = finished.pregame;
  assert.deepEqual(meetings.rows.map(row => row.id),['first','second']);
  assert.deepEqual(nbaOut,{names:[['丙','乙'],[]],counts:[5,null]});
  assert.deepEqual(scheduled.pregame.nbaOut,{names:[[],[]],counts:[null,0]});
  assert.deepEqual(live.pregame.nbaOut,{names:[['甲','辛'],[]],counts:[3,null]});
  for (const locked of [false,true]) {
    const previous = {...finished.pregame,locked};
    const pregame = freezePregame(scheduled,previous,{});
    assert.deepEqual(pregame.nbaMeetings,meetings);
    assert.deepEqual(pregame.nbaOut,nbaOut);
    assert.equal(pregame.locked,locked);
  }
});

test('缺球季檔沿用交手，兩側無傷停資料不新增缺陣，跳過其他運動和無效賽事',async () => {
  const existing = {locked:true,nbaMeetings:{rows:[]},nbaOut:{names:[[],[]],counts:[0,null]}};
  const saved = fixture({pregame:{...structuredClone(existing),sides:[injuries([out('Long')]),null]}});
  const beforeMissing = structuredClone(saved.pregame);
  const empty = fixture({pregame:{locked:true}});
  await capture([saved,empty],null);
  assert.deepEqual(saved.pregame,beforeMissing);
  assert.deepEqual(empty.pregame,{locked:true});

  const skipped = [{sport:'football'},{sport:'nfl'},{sport:'hockey'},{status:'cancelled'},
    {status:'postponed'},{away:{key:'TBD',pending:true}},{home:{key:''}},{pregame:null}].map(fixture);
  const before = structuredClone(skipped);
  await capture(skipped);
  assert.deepEqual(skipped,before);
});

test('沒有中文名的缺陣球員列英文姓氏並去掉 Jr.、II 等後綴，仍按場均分鐘取前兩位',async () => {
  const finished = fixture();
  await capture([finished],{...archive,games:{...archive.games,
    first:{...first,box:{players:[{1:['24:00'],2:['40:00'],3:['32:00'],5:['46'],6:['45']},null]}}}});
  assert.deepEqual(finished.pregame.nbaOut,{names:[['Only','丙'],[]],counts:[5,null]});
  const suffixed = fixture({pregame:{locked:true,sides:[injuries([
    out('Dereck Lively II'),out('Gary Payton Jr.'),out('Long')]),null]}});
  await capture([suffixed]);
  assert.deepEqual(suffixed.pregame.nbaOut,{names:[['乙','Lively'],[]],counts:[3,null]});
});
