import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {parseCardSummary,scoreboardIncidentCards} from './football-cards.mjs';
import {parseCardLines,storeCardLine} from './football-card-lines.mjs';
import {indexRefereeCards,refereeCardStats,recentTeamCardStats,teamCardStats,cardOverResults} from './football-card-metrics.mjs';
import {footballReferee,localizedReferee} from './football-referee-names.mjs';
import refereeNames from '../data/football-referee-names.json' with {type:'json'};
import {matchReferee,parseObserverReferees,parseWikiReferees} from './football-referee-sources.mjs';
import {checkCardArchive} from './check-football-cards.mjs';
import {storeCardAssignment,storeCardResult,updateFootballCards} from './update-football-cards.mjs';
import {readCornerJson,writeCornerJson} from './football-corners.mjs';

const league = 'eng.1', eventId = '1234', key = league+'/'+eventId;
const start = '2026-10-02T19:00Z', seen = '2026-10-02T18:00Z', ended = '2026-10-02T20:55Z',
  observedAt = '2026-10-03T01:00Z', teams = ['359','363'];
const fixture = {eventId,league,start,teams,score:[2,0]};
const archived = {season:2026,updatedAt:observedAt,matches:{},assignments:{}};
const referee = footballReferee('木村　博之');
const record = {eventId,league,start,teams,yellow:[2,1],red:[0,1],fouls:[9,10],bookings:[2,3],endedAt:ended,referee};

function summary() {
  const statistics = (yellow,red,fouls) => Object.entries({yellowCards:yellow,redCards:red,foulsCommitted:fouls})
    .map(([name,displayValue]) => ({name,displayValue:String(displayValue)}));
  return {header:{id:eventId,season:{year:2026},competitions:[{id:eventId,date:start,endDate:ended,
    status:{type:{name:'STATUS_FULL_TIME',completed:true}},competitors:[
      {homeAway:'away',team:{id:teams[1]},score:'0'},{homeAway:'home',team:{id:teams[0]},score:'2'},
    ]}]},boxscore:{teams:[{team:{id:teams[1]},statistics:statistics(1,1,10)},
    {team:{id:teams[0]},statistics:statistics(2,0,9)}]}};
}

test('ESPN 黃紅牌保留零，依主客隊排列，比分或身分不合拒收', () => {
  const payload = summary();
  const result = parseCardSummary(payload,key,fixture,2026,observedAt);
  assert.deepEqual(result,{eventId,league,start,teams,yellow:[2,1],red:[0,1],fouls:[9,10],endedAt:ended});
  assert.equal(parseCardSummary(payload,key,{...fixture,teams:teams.toReversed()},2026,observedAt),null);
  assert.equal(parseCardSummary(payload,key,{...fixture,score:[3,0]},2026,observedAt),null);
  assert.equal(parseCardSummary(payload,key,{...fixture,start:ended},2026,observedAt),null);
  payload.boxscore.teams[0].statistics.pop();
  assert.equal(parseCardSummary(payload,key,fixture,2026,observedAt).fouls,undefined);
  payload.boxscore.teams[0].statistics.pop();
  assert.equal(parseCardSummary(payload,key,fixture,2026,observedAt),null);
});

test('罰牌盤計入正規時間、場上球員及紅牌權重，與原始牌數分開', () => {
  const payload = summary();
  payload.rosters = teams.map((id,side) => ({team:{id},roster:Array.from({length:12},(_,n) =>
    ({athlete:{id:side+'-'+n},starter:n < 11,subbedIn:false}))}));
  const card = (id,side,player,type,wallclock) => ({id,type:{type},wallclock,period:{number:2},
    team:{id:teams[side]},participants:[{athlete:{id:side+'-'+player}}]});
  payload.keyEvents = [card('1',0,0,'yellow-card','2026-10-02T20:00Z'),card('2',0,11,'yellow-card','2026-10-02T20:05Z'),
    card('3',1,2,'yellow-card','2026-10-02T20:10Z'),card('4',1,2,'red-card','2026-10-02T20:15Z'),
    {id:'5',type:{type:'end-regular-time'},wallclock:ended,period:{number:2}}];
  const parsed = parseCardSummary(payload,key,fixture,2026,observedAt);
  assert.deepEqual(parsed.bookings,[1,3]);
  assert.deepEqual(parsed.yellow,[2,1]);
  payload.keyEvents.shift();
  assert.equal(parseCardSummary(payload,key,fixture,2026,observedAt).bookings,undefined);
});

test('第二黃退場計兩黃一紅，國際盤計三點，替補牌與終場後牌不入盤', () => {
  const payload = summary();
  payload.boxscore.teams[0].statistics.find(row => row.name === 'yellowCards').displayValue = '0';
  payload.rosters = teams.map((id,side) => ({team:{id},roster:Array.from({length:12},(_,n) =>
    ({athlete:{id:side+'-'+n},starter:n < 11,subbedIn:false}))}));
  const card = (id,side,player,type,wallclock,text) => ({id,type:{type},wallclock,text,period:{number:2},
    team:{id:teams[side]},participants:[{athlete:{id:side+'-'+player}}]});
  payload.keyEvents = [card('1',0,0,'yellow-card','2026-10-02T20:00Z'),
    card('2',0,11,'yellow-card','2026-10-02T20:05Z'),card('3',1,2,'yellow-card','2026-10-02T20:10Z'),
    card('4',1,2,'red-card','2026-10-02T20:15Z','Second yellow card to Player (Away).'),
    {id:'5',type:{type:'end-regular-time'},wallclock:ended,period:{number:2}}];
  const parsed = parseCardSummary(payload,key,fixture,2026,observedAt);
  assert.deepEqual(parsed.yellow,[2,2]);
  assert.deepEqual(parsed.red,[0,1]);
  assert.deepEqual(parsed.bookings,[1,3]);
});

test('原始統計有差異時，完整文字直播與具名時間軸一致才覆核牌數', () => {
  const payload = summary();
  payload.keyEvents = [{id:'1',type:{type:'yellow-card'},period:{number:2},wallclock:'2026-10-02T20:00Z',
    team:{id:teams[0]},participants:[{athlete:{id:'123',displayName:'Player One'}}]},
  {id:'2',type:{type:'end-regular-time'},period:{number:2},wallclock:ended}];
  assert.deepEqual(parseCardSummary(payload,key,fixture,2026,observedAt).yellow,[2,1]);
  payload.commentary = [{play:{...payload.keyEvents[0],team:{displayName:'Home'},participants:[{athlete:{displayName:'Player One'}}]}},
    {text:'Match ends, Home 2, Away 0.'}];
  assert.deepEqual(parseCardSummary(payload,key,fixture,2026,observedAt).yellow,[1,0]);
  assert.deepEqual(parseCardSummary(payload,key,fixture,2026,observedAt).red,[0,0]);
  payload.commentary[0].play.participants = [];
  assert.deepEqual(parseCardSummary(payload,key,fixture,2026,observedAt).yellow,[2,1]);
});

test('文字直播放在終場哨後的牌不入統計，即使事件時鐘較早或只出現在文字直播', () => {
  const payload = summary(), game = payload.header.competitions[0];
  game.competitors[0].team.displayName = 'Away';
  game.competitors[1].team.displayName = 'Home';
  const card = (id,type,side) => ({id,type:{type},wallclock:'2026-10-02T20:50Z',period:{number:2},
    team:game.competitors[1-side].team,participants:[{athlete:{id,displayName:'Player '+id}}]});
  payload.keyEvents = [card('1','yellow-card',0),card('2','yellow-card',0),card('3','red-card',1),
    {id:'5',type:{type:'end-regular-time'},wallclock:ended,period:{number:2}}];
  payload.commentary = [{play:payload.keyEvents[0]},{play:payload.keyEvents[1]},
    {text:'Second Half ends, Home 2, Away 0.'},{play:payload.keyEvents[2]},
    {play:{...card('4','yellow-card',1),team:{displayName:'Away'}}},{text:'Match ends, Home 2, Away 0.'}];
  const parsed = parseCardSummary(payload,key,fixture,2026,observedAt);
  assert.deepEqual(parsed.yellow,[2,0]);
  assert.deepEqual(parsed.red,[0,0]);
});

test('延長比賽只收可和官方整場數對上的正規時間牌數，犯規留空', () => {
  const payload = summary();
  const game = payload.header.competitions[0];
  game.status.type.name = 'STATUS_FINAL_AET';
  assert.equal(parseCardSummary(payload,key,fixture,2026,observedAt),null);
  const card = (id,side,type,number,wallclock) => ({id,type:{type},wallclock,period:{number},team:{id:teams[side]}});
  payload.keyEvents = [card('1',0,'yellow-card',1,'2026-10-02T19:12Z'),
    card('2',0,'yellow-card',2,'2026-10-02T20:30Z'),card('3',1,'yellow-card',2,'2026-10-02T20:40Z'),
    {id:'5',type:{type:'end-regular-time'},wallclock:ended,period:{number:2}},
    card('6',1,'red-card',3,'2026-10-02T21:09Z')];
  const parsed = parseCardSummary(payload,key,fixture,2026,observedAt);
  assert.deepEqual(parsed.yellow,[2,1]);
  assert.deepEqual(parsed.red,[0,0]);
  assert.equal(parsed.fouls,undefined);
});

test('只把同場的賽前指派帶入完賽資料', () => {
  const archive = structuredClone(archived);
  assert.equal(storeCardAssignment(archive,key,fixture,null,seen),false);
  assert.equal(storeCardAssignment(archive,key,fixture,referee,start),false);
  assert.equal(storeCardAssignment(archive,key,fixture,referee,seen),true);
  assert.equal(storeCardResult(archive,key,fixture,{yellow:[2,1],red:[0,1]}),true);
  assert.deepEqual(archive.matches[key].referee,referee);
  assert.equal(archive.matches[key].refereeUnconfirmed,true);
  assert.equal(storeCardResult(archive,key,fixture,{yellow:[2,1],red:[0,1]}),false);
  assert.equal(storeCardResult(archive,key,fixture,null,referee),true);
  assert.equal(archive.matches[key].refereeUnconfirmed,undefined);
  assert.equal(storeCardResult(archive,key,{...fixture,start:ended},null),false);
});

test('主裁兩季分國際賽事與所屬頂級聯賽，排除錯誤賽季、訪問聯賽及尚未完賽', () => {
  const official = footballReferee('Michael Oliver');
  const samples = (leagues,at) => Object.fromEntries(leagues.map((l,i) =>
    [String(i),{...record,league:l,referee:official,start:at,endedAt:null}]));
  const old = samples(['eng.1','eng.1','eng.1','uefa.europa.conf','fifa.world','uefa.champions'],'2025-10-01T19:00Z');
  const current = samples(['eng.1','eng.1','esp.1','uefa.nations','fifa.friendly'],'2026-10-01T12:00Z');
  const history = indexRefereeCards({2024:{matches:old},2025:{matches:old},2026:{matches:{...current,
    unconfirmed:{...current['0'],refereeUnconfirmed:true},
    future:{...current['1'],start:'2026-10-02T20:00Z'}}}});
  const cut = Date.parse(start);
  assert.deepEqual(refereeCardStats(official,history,2026,cut),{name:'麥可・奧利佛',
    international:{n:5,yellow:3,red:1},domestic:{n:5,yellow:3,red:1},
    sides:{n:10,international:true,domestic:true,values:[2,2]}});
  assert.deepEqual(refereeCardStats(official,indexRefereeCards({2026:{matches:current}}),2026,cut),
    {name:'麥可・奧利佛',international:null,domestic:null,sides:null});
});

test('主裁全表使用中文格式，禁止已知港式譯名', () => {
  const banned = /米高|奧利華|卡華拿治|安祖|史超活|泰萊|包臣|賀拿姆|高華斯/u;
  const originalHan = new Set(['Chae Sang-hyeop','Choi Hyun-jai','Jansen Foo','Ma Ning',
    'Ngô Duy Lân','Shen Yinhao','Tam Ping Wun','Zhang Lei']);
  for (const [name,{zh}] of Object.entries(refereeNames)) {
    assert.doesNotMatch(zh,banned,name);
    assert.match(zh,/^\p{Script=Han}+(?:・\p{Script=Han}+)*$/u,name);
    if (/\p{Script=Latin}/u.test(name) && !originalHan.has(name)) assert.ok(zh.includes('・'),name);
    assert.equal(localizedReferee(footballReferee(name)),zh,name);
  }
  assert.equal(localizedReferee(footballReferee('M Oliver')),'麥可・奧利佛');
  assert.equal(localizedReferee(referee),'木村博之');
});

test('隊伍主客方向、兩隊黃牌合計及固定分組分開計算', () => {
  const rows = Array.from({length:5},(_,i) => ({teams,league,season:2026,cards:{...record,yellow:[i,1]}}));
  delete rows[0].cards.red;
  rows.push({teams,league,season:2026});
  const sample = teamCardStats(rows,teams[1]);
  assert.deepEqual(sample.yellow,{n:5,values:[1,2]});
  assert.deepEqual(sample.fouls,{n:5,values:[10,9]});
  assert.deepEqual(sample.red,{n:4,values:[1,0]});
  assert.deepEqual(sample.total,{n:5,value:3});
  assert.deepEqual(sample.distribution.counts,[2,1,1,1,0]);
});

test('近十場先定範圍再找牌數，缺資料的場次不以較早比賽替補', () => {
  const rows = Array.from({length:11},(_,i) => ({teams,cards:i % 2 ? record : null}));
  rows[10].cards = record;
  assert.deepEqual(recentTeamCardStats(rows,teams[1]),{yellow:{n:5,values:[1,2]},total:{n:5,value:3}});
});

test('未譯名只輸出整理中狀態，對帳明列缺譯名與同場不符', () => {
  const unknown = footballReferee('Unlisted Person');
  assert.deepEqual(refereeCardStats(unknown,new Map(),2026,Date.parse(start)),{pendingTranslation:true});
  const archive = {...archived,matches:{[key]:{...record,referee:unknown}}};
  assert.match(checkCardArchive(archive)[0],/缺少繁體中文譯名/);
  assert.ok(checkCardArchive(archive,{[key]:{...fixture,teams:teams.toReversed()}}).some(row => /比分底稿不符/.test(row)));
  assert.deepEqual(checkCardArchive({...archive,matches:{[key]:record}},{[key]:fixture}),[]);
});

const quote = {line:4.5,prices:{over:1.91,under:1.91}};
const pinLine = {...record,unit:'Bookings',source:'pinnacle',observedAt:seen,total:quote};

test('歷史過盤只用各場自己的賽前盤口並檢查 80% 和五場門檻', () => {
  const rows = Array.from({length:6},(_,i) => ({...fixture,id:String(1200+i),season:2026,cards:record}));
  const lines = {2026:{matches:Object.fromEntries(rows.slice(0,5).map((row,i) => [league+'/'+row.id,
    {...pinLine,eventId:row.id,total:{...quote,line:[4.5,5,5.5,4.75,5.25][i]}}]))}};
  lines[2026].matches[key] = pinLine;
  assert.deepEqual(cardOverResults(rows,lines),{n:5,counts:[1,1,1,1,1]});
  assert.equal(cardOverResults([...rows,{...rows[0],id:'1299'}],lines),null);
  assert.equal(cardOverResults(rows.slice(0,4),lines),null);
  lines[2026].matches[league+'/'+rows[0].id].observedAt = start;
  assert.equal(cardOverResults(rows,lines),null);
  assert.equal(cardOverResults(rows,{2026:{matches:{[key]:pinLine}}}),null);
});

test('Pinnacle 以主賽事及罰牌子賽事對應主線，開賽後封存', () => {
  const original = {type:'matchup',units:'Regular',status:'pending',isLive:false,startTime:start,id:101,
    participants:[{name:'Arsenal',alignment:'home'},{name:'Chelsea',alignment:'away'}]};
  const child = {...original,units:'Bookings',id:102,parentId:101};
  const market = {matchupId:102,isAlternate:false,status:'open',type:'total',period:0,
    prices:[{designation:'over',points:4.5,price:-110},{designation:'under',points:4.5,price:-110}]};
  const [line] = parseCardLines([original,child],[market],seen);
  assert.deepEqual(line.total,quote);
  assert.deepEqual(parseCardLines([original,{...child,isLive:true}],[market],seen),[]);
  assert.deepEqual(parseCardLines([original,child],[market,{...market}],seen),[]);
  const archive = {season:2026,matches:{},updatedAt:null};
  const game = {id:eventId,status:'scheduled',start,home:{id:teams[0]},away:{id:teams[1]}};
  assert.equal(storeCardLine(archive,league,game,line,seen),true);
  assert.equal(storeCardLine(archive,league,game,line,start),false);
  assert.equal(storeCardLine(archive,league,{...game,start:observedAt},{...line,start:observedAt},ended),false);
  assert.equal(storeCardLine(archive,league,game,{...line,start:ended},seen),false);
  assert.deepEqual(checkCardArchive(archive,{}, {lines:true}),[]);
});

test('指派解析只接受同場並辨識維基的不同比分連字號', () => {
  const html = '<h2><a href="/matches?dateFrom=2026-10-02">Fri</a></h2>'+
    '<a class="group mr-row" href="/match/4"><span class="tabular-nums">20:00</span><span>GMT+1</span>'+
    '<span class="mr-tn">Arsenal</span><span class="mr-tn">Chelsea</span><span class="mr-rn"><b>Michael Oliver</b></span></a>';
  const appointments = parseObserverReferees(html);
  assert.equal(matchReferee(appointments,league,fixture,{pending:true}).key,'michael oliver');
  assert.equal(matchReferee(appointments,league,{...fixture,teams:teams.toReversed()},{pending:true}),null);
  assert.equal(matchReferee(appointments,league,{...fixture,start:ended},{pending:true}),null);
  const wiki = '<div class="footballbox"><span class="bday dtstart">2026-10-02</span>'+
    '<th class="fhome">Arsenal</th><th class="fscore">2−0</th><th class="faway">Chelsea</th>'+
    '<div>Referee: <a href="/wiki/Test">Michael Oliver</a> (England)</div>';
  assert.equal(matchReferee(parseWikiReferees(wiki),league,fixture).key,'michael oliver');
  const conference = {...fixture,teams:['20703','3611'],names:[["Inter D'Escaldes"],['KAA Gent']]};
  assert.equal(matchReferee([{date:'2026-10-02',teams:["Inter Club d'Escaldes",'Gent'],score:[2,0],
    name:'Michael Oliver'}],'uefa.europa.conf',conference).key,'michael oliver');
});

test('國際賽摘要缺項時，比分逐球紀錄保留有牌事件與主客方向', () => {
  const details = [{yellowCard:true,team:{id:teams[0]},clock:{displayValue:"90'+1'"}},
    {redCard:true,team:{id:teams[1]},clock:{displayValue:"103'"}}];
  assert.equal(scoreboardIncidentCards({details:[]},fixture),null);
  assert.deepEqual(scoreboardIncidentCards({details},{...fixture,extended:true}),
    {yellow:[1,0],red:[0,0],cardsSource:'espn-scoreboard'});
  assert.equal(scoreboardIncidentCards({details:[{yellowCard:true,team:{id:'888'}}]},fixture),null);
});

test('定時抓取保存待賽指派、完賽統計，來源遭擋後下次不再查詢', async t => {
  const root = await mkdtemp(join(tmpdir(),'football-cards-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const upcoming = {id:'1235',start:'2026-10-04T19:00Z',status:'scheduled',home:{id:teams[0]},away:{id:teams[1]}};
  await writeCornerJson(root,['today.json'],{leagues:[{id:league,games:[upcoming]}]});
  await writeCornerJson(root,['football-history','2026.json'],{[key]:fixture});
  const html = '<h2><a href="/matches?dateFrom=2026-10-04">Sun</a></h2>'+
    '<a class="group mr-row" href="/match/7"><span class="tabular-nums">20:00</span><span>GMT+1</span>'+
    '<span class="mr-tn">Arsenal</span><span class="mr-tn">Chelsea</span><span class="mr-rn"><b>Michael Oliver</b></span></a>';
  let blocked = false;
  const called = [];
  const fetcher = async url => {
    called.push(url);
    if (url.includes('site.api.espn.com')) return Response.json(summary());
    if (url.endsWith('/E0.csv')) return new Response('Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,Referee\n02/10/2026,20:00,Arsenal,Chelsea,2,0,M Oliver');
    if (url.includes('referee.observer')) return blocked ? new Response('',{status:403}) : new Response(html);
    throw new Error('Unexpected source '+url);
  };
  const now = new Date('2026-10-03T12:00Z');
  const run = () => updateFootballCards({dataDir:root,now,log:() => {},
    network:{fetcher,clock:() => +now,wait:async () => {}}});
  await run();
  const results = await readCornerJson(root,'football-cards','2026.json');
  assert.deepEqual(results.matches[key].yellow,[2,1]);
  assert.equal(results.assignments[league+'/1235'].referee.key,'michael oliver');
  blocked = true;
  await run();
  const status = await readCornerJson(root,'status.json');
  assert.equal(status.footballCards.blocked.observer,'HTTP 403');
  called.length = 0;
  await run();
  assert.deepEqual(called,[]);
  assert.deepEqual(await readCornerJson(root,'football-cards','2026.json'),results);
});
