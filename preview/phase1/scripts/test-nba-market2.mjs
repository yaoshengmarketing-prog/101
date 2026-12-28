import test from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import '../assets/nba-tabs.js';
import format from '../assets/format.js';

globalThis.Phase1Format = format;
import {parseNbaBox,validNbaBox} from './nba-box.mjs';
import {appendLineObservations,importTaiwanLines,latestTotals,observedMarkets,storeLineObservations,
  verifyLineSnapshots,verifyStoredLineObservations} from './nba-line-snapshots.mjs';
import {taiwanObservations} from './snapshot-nba-taiwan.mjs';

const ui = globalThis.Phase1NbaTabs;
const season = 2026;
const date = (d,h=6) => new Date(Date.UTC(2026,11,d,h)).toISOString();
const sum = values => values.reduce((a,b) => a+b,0);
const game = (d,away,home,box) => ({
  start:date(d),day:date(d).slice(0,10),teams:['LAL','OKC'],periods:[away,home],
  totals:[away,home].map(row => [sum(row),sum(row.slice(0,2)),sum(row.slice(2,4))]),
  parity:[(sum(away)+sum(home))%2,(sum(away.slice(0,2))+sum(home.slice(0,2)))%2,sum(away)%2,sum(home)%2],box,
});
const record = (index,away,home,box,side=0) => ({game:game(index,away,home,box),id:String(index),side});
const lineupGame = {id:'100',start:date(29),away:{key:'LAL'},home:{key:'OKC'},status:'scheduled'};
const boxLine = (pts,minutes='30',starter=true) => [minutes,starter,pts,pts%6,pts%8,pts%4,18,8];

test('完賽技術統計使用欄位鍵，分鐘、先發、出手、三分與明確缺陣各自保留', () => {
  const team = id => ({id});
  const keys = ['minutes','points','fieldGoalsMade-fieldGoalsAttempted','threePointFieldGoalsMade-threePointFieldGoalsAttempted','rebounds','assists'];
  const played = {athlete:{id:'101',displayName:'Test Player'},starter:false,didNotPlay:false,stats:['31:20','12','5-14','2-5','6','4']};
  const missing = {athlete:{id:'999',displayName:'Missing Stats'},didNotPlay:false,stats:['0']};
  const absent = {athlete:{id:'102',displayName:'Test Reserve'},starter:false,didNotPlay:true,stats:[]};
  const stats = (name,displayValue) => ({name,displayValue});
  const teams = [{team:team('1'),statistics:[stats(keys[2],'44-88'),stats('freeThrowsMade-freeThrowsAttempted','12-20'),
    stats('offensiveRebounds','11'),stats('turnovers','13'),stats('totalTurnovers','15')]}];
  const {box,names} = parseNbaBox({teams,players:[{team:team('1'),
    statistics:[{keys,names:['MIN','PTS'],athletes:[played,missing,absent]}]}]},['1','2']);
  assert.deepEqual(box.players,[{'101':['31:20',false,12,4,6,2,14,5],'102':null},null]);
  assert.deepEqual(box.teams,[[88,20,11,15],null]);
  assert.deepEqual(names,{'101':'Test Player','102':'Test Reserve'});
  assert.ok(validNbaBox(box,id => Object.hasOwn(names,id)));
  assert.ok(!validNbaBox({...box,teams:[[0,0,0,0],null]},() => true));
});

test('球員近五次只計出賽，列出區間未出賽，本季中位數、四分位與整數門檻分布', () => {
  const scores = [10,11,12,13,14,15,16,17,18,19];
  const games = scores.map((points,i) => game(i+1,[20,30,25,25],[30,25,25,30],
    {players:[{'1':boxLine(points,'29:15',i!==9)},null]})).reverse();
  games.splice(2,0,game(9,[0,0,0,0],[0,0,0,0],{players:[{'1':null},null]}));
  const form = ui.playerForm(games,'1');
  assert.deepEqual(form.recent.map(row => row.line[2]),[19,18,17,16,15]);
  assert.deepEqual(form.recent[0].line.slice(0,2),['29:15',false]);
  assert.deepEqual(form.absent.map(row => row.game.day),['2026-12-09']);
  assert.equal(form.count,10);
  assert.deepEqual(form.medians,[14.5,2.5,3,2]);
  assert.deepEqual(form.quartiles,[12.25,14.5,16.75]);
  assert.deepEqual(form.thresholds,[[10,9,1,0],[15,4,1,5],[20,0,0,10]]);
  assert.equal(ui.playerForm(games.slice(0,-1),'1').medians,undefined);
  assert.equal(ui.playerForm(games.slice(0,2),'1').recent.length,2);
});

test('主力取本場先發與最新可用名單的近五場時間，缺陣和已離隊球員排除', () => {
  const box = players => ({players:[players,null]});
  const index = i => record(i,[1,1,1,1],[2,2,2,2],box(i===10 ?
    {'1':boxLine(8),'2':boxLine(5,'24'),'3':boxLine(2,'3'),'4':null} :
    {'1':boxLine(3,'2'),'2':boxLine(12,'31'),'3':null,'8':boxLine(5,'44')}));
  const fixtures = [10,9,8,7,6,5].map(index);
  const archive = {players:{1:'First',2:'Second',3:'Third',4:'Fourth',8:'Eighth'}};
  const names = {1:'甲',2:'乙',3:'丙',4:'丁',8:'辛'};
  assert.deepEqual(ui.mainPlayers(fixtures,{players:['丁']},archive,names),['4','2','1','3']);
  assert.deepEqual(ui.mainPlayers(fixtures,null,archive,names,[{name:'Second',status:'缺陣'}]),['1','3']);
  assert.equal(ui.localizePlayer(archive,names)('SECOND'),'乙');
  assert.equal(ui.localizePlayer(archive,names)('Unknown Player'),'Unknown Player');
});

test('分差保持主減客的正負號，四區間含邊界，延長賽分開核對總分與雙隊的單雙', () => {
  const deltas = [1,5,6,10,11,15,16,26,0,-1,-5,-6,-10,-11,-15,-16,-26];
  const rows = deltas.map((delta,i) => record(i+1,[30,30,30,30],[30+delta,30,30,30]));
  assert.deepEqual(ui.marginCounts(rows,0),[2,2,2,2,1,2,2,2,2]);
  const multi = record(17,[25,25,15,35,6,3],[20,20,30,30,6,8]);
  const one = record(18,[30,20,32,18,4],[32,22,24,22,5]);
  assert.deepEqual(ui.margins(multi.game),[-10,0,5]);
  assert.deepEqual(ui.margins(one.game),[4,0,1]);
  assert.deepEqual(ui.overtime([multi,one,rows[0]]),{count:2,total:3,extra:16,parity:[2,1,1]});
  assert.deepEqual(ui.overtime([rows[0]]),{count:0,total:1,extra:null,parity:[0,0,0]});
});

test('節奏共享回合，進攻籃板延續同回合，延長換算分鐘，首節占比平均逐場算', () => {
  const teamA = [90,20,10,12], teamB = [80,10,8,10];
  const first = record(10,[25,25,25,25],[20,30,30,20],undefined);
  const second = record(11,[30,20,30,20,10],[29,21,26,24,8],{teams:[teamA,teamB]});
  const possessions = (90+0.44*20-10+12+80+0.44*10-8+10)/2;
  const pace = ui.efficiency([first,second]);
  assert.equal(pace.count,1);
  [48*possessions/53,11000/possessions,10800/possessions].forEach((expected,i) =>
    assert.ok(Math.abs(pace.values[i]-expected) < 1e-10));
  assert.deepEqual(ui.efficiency([{...second,side:1}]).values,[pace.values[0],pace.values[2],pace.values[1]]);
  const average = (100*(45/200+59/218)/2).toFixed(1);
  assert.deepEqual(ui.firstQuarter([first,second]),{count:2,values:[average+'%','3.0']});
});

test('同一批賽事按主客、大小及等於直接計數，只使用各場國際盤', () => {
  const a = n => [n,0,0,0];
  const inputs = [[110,120],[100,120],[120,110],[120,100],[110,115],[100,101],[110,120],[112,113],[111,113],[130,100]];
  const rows = inputs.map(([away,home],i) => record(i+1,a(away),a(home)));
  const selection = (index,lines) => [rows[index].id + '/' + rows[index].game.start,lines];
  const totals = Object.fromEntries([
    selection(5,{taiwan:200,international:211}),selection(6,{taiwan:230}),selection(7,{international:225}),selection(8,{international:225}),
  ]);
  const result = ui.resultTotals(rows,totals);
  assert.deepEqual(result,[0,2,0,0,1]);
});

test('NBA 勝負與總分只在國際盤覆蓋率達八成時顯示', () => {
  const rows = Array.from({length:15},(_,i) => record(i+1,[30,30,30,30],[28,28,28,28]));
  const archive = {schema:1,players:{},games:Object.fromEntries(rows.map(({id,game}) => [id,{...game,teamShots:[null,null],race:[null,null,null]}]))};
  const render = covered => ui.content(lineupGame,archive,{},{},['客隊','主隊'],{
    totals:Object.fromEntries(rows.map(({id,game},i) => [id+'/'+game.start,
      {taiwan:231.5,...(i < covered ? {international:233.5} : {})}])),
  }).periods;
  const minimum = rows.length * 4 / 5;
  assert.doesNotMatch(render(minimum-1),/勝負與總分|參考門檻 225 分/);
  assert.match(render(minimum),/勝負與總分[\s\S]*等於盤口/);
});

// 每場都有兩隊的技術統計，場數刻意超過近 10 場與近 5 場的視窗。
const archive = {
  schema:1,season,updatedAt:'2026-12-07T16:05:00Z',players:{1:'Walker Kessler'},
  games:Object.fromEntries(Array.from({length:14},(_,i) => [String(i+1),{
    ...game(i+1,[27,24,26,29],[24,29,27,23],{
      players:[{1:boxLine(10+i)},null],teams:[[88,20,11,15],[85,18,10,14]],
    }),
    tip:null,tipMissing:'event',firstScore:null,firstGoal:null,race:[null,null,null],lastScore:null,
    firstShot:null,teamShots:[null,null],lead:null,
  }])),
};
const catalog = {LAL:{taiwan:'湖人'},OKC:{taiwan:'雷霆'}};
const names = {1:'沃克・凱斯勒'};

test('實際分頁略去更新時間，5、10、整季各用自己的視窗，隱藏缺資料分頁與裁判', () => {
  const panels = ui.content(lineupGame,archive,catalog,names,['湖人','雷霆'],{disclosure:() => 'open'});
  assert.match(panels.players,/沃克・凱斯勒.*本季出賽/s);
  assert.match(panels.players,/參考門檻（分）.*高於（場）.*等於（場）.*低於（場）/s);
  assert.match(panels.recent,/每 48 分鐘回合/);
  assert.doesNotMatch(panels.recent,/12\/08 00:05 更新/);
  assert.match(panels.recent,/本季<\/th><th[^>]*>近 10 場<\/th><th[^>]*>近 5 場/);
  const seasonGames = Object.keys(archive.games).length;
  const samples = [...panels.recent.matchAll(/樣本<\/th><td>(\d+) 場<\/td><td>(\d+) 場<\/td><td>(\d+) 場<\/td>/g)]
    .map(row => row.slice(1).map(Number));
  assert.deepEqual(samples,[[seasonGames,10,5],[seasonGames,10,5]]);
  const html = ui.layout({...panels,lineup:'先發陣容'},'#tab-players');
  assert.match(html,/aria-controls="tab-players" aria-selected="true"/);
  assert.doesNotMatch(html.replace(/<[^>]+>/g,''),/[a-z]|裁判|來源|即將推出|贏|穩|賺|優勢|獲利|必勝/i);
  const older = Object.fromEntries(Object.entries(archive.games).map(([id,g]) => {
    const {box,...legacy} = g;
    return [id,legacy];
  }));
  const prior = ui.content(lineupGame,{...archive,games:older},catalog,names,['湖人','雷霆']);
  assert.equal(prior.players,'');
  assert.doesNotMatch(prior.recent,/節奏與每百回合得失分/);
  assert.doesNotMatch(ui.layout(prior,'#tab-players'),/id="tab-players"/);
  assert.doesNotMatch(ui.layout({players:panels.players},'#tab-players'),/role="tablist"/);
});

test('球員分頁的整季數據與說明採用白話標籤，未滿 10 場仍顯示累積中', () => {
  const technicalLabels = /百分位|四分位|中位[數值]|分位[數點值]|\b(?:p[\s_-]*(?:25|50|75)|percentiles?|quartiles?|medians?)\b/i;
  const panels = ui.content(lineupGame,archive,catalog,names,['湖人','雷霆'],{disclosure:() => 'open'});
  const html = ui.layout(panels,'#tab-players');
  assert.doesNotMatch(html,technicalLabels);
  assert.match(panels.players,/<span class="stat-scope">本季各項數據的中間水準<\/span>/);
  assert.match(panels.players,/<span class="stat-scope">本季得分分布<\/span>/);
  const stats = [...panels.players.matchAll(/<span class="stat-label">([^<]+)<\/span><strong class="stat-value">([\d.]+)<\/strong>/g)];
  assert.deepEqual(stats.slice(0,7).map(([,label]) => label),
    ['得分','助攻','籃板','三分命中','較低的四分之一場次上限','中間水準','較高的四分之一場次下限']);
  assert.match(panels.players,/本季出賽滿 10 次後，才顯示各項數據的中間水準與得分分布/);
  const tiny = {...archive,games:{1:archive.games[1]}};
  const small = ui.content(lineupGame,tiny,catalog,names,['湖人','雷霆']);
  assert.doesNotMatch(ui.layout(small,'#tab-players'),technicalLabels);
  assert.match(small.players,/最近 1 次出賽/);
  assert.match(small.players,/本季中間水準與得分分布　累積中/);
  assert.doesNotMatch(small.players,/參考門檻/);
});

const fixture = {...lineupGame,start:date(7,5),espnId:'100'};
const observation = (hour,extra={}) => ({
  id:'100',start:fixture.start,away:'LAL',home:'OKC',kind:'international',channel:'pinnacle',
  observedAt:date(6,hour),market:'total',status:'available',line:225.5,prices:{over:1.9,under:1.9},...extra,
});
const empty = () => ({schema:1,season,games:{}});
const fixtureKey = '100/' + fixture.start;

test('NBA 總分採用官網觀測，沒有官網總分時採用戰情室', () => {
  const fallback = observation(3,{kind:'taiwan',channel:'taiwan-scoreboard',line:225});
  const official = observation(2,{kind:'taiwan',channel:'taiwan-official',line:224});
  assert.equal(latestTotals(appendLineObservations(empty(),[fallback])).games[fixtureKey].taiwan,225);
  assert.equal(latestTotals(appendLineObservations(empty(),[fallback,official])).games[fixtureKey].taiwan,224);
});

test('觀測去重、同線改價、改線、暫停分開，匯入舊觀測會重算，改期保留原時段', () => {
  const origin = observation(1), repeated = observation(2), price = observation(4,{prices:{over:1.8,under:2}});
  const added = observation(5,{line:226}), pause = observation(6,{status:'suspended',line:null,prices:{}});
  const archive = appendLineObservations(empty(),[pause,price,origin,repeated,added,price]);
  verifyLineSnapshots(archive,season);
  const series = archive.games[fixtureKey].markets['international/pinnacle/total'];
  assert.deepEqual(series.map(r => [r.lineChanged,r.sameLinePriceChanged,r.statusChanged]),[
    [false,false,false],[false,true,false],[true,false,false],[true,false,true]]);
  assert.deepEqual(series.map(row => row.lastObservedAt),[repeated,price,added,pause].map(row => row.observedAt));
  assert.deepEqual(appendLineObservations(archive,[repeated,price]),archive);
  assert.equal(appendLineObservations(archive,[observation(3)]).games[fixtureKey].markets['international/pinnacle/total'][0].lastObservedAt,date(6,3));
  assert.deepEqual(latestTotals(archive).games,{[fixtureKey]:{international:226}});
  const amended = appendLineObservations(archive,[observation(12,{start:date(8),line:229})]);
  assert.equal(Object.keys(amended.games).length,2);
  assert.throws(() => appendLineObservations(archive,[observation(4)]),/互相衝突/);
  assert.throws(() => appendLineObservations(empty(),[observation(2,{observedAt:date(8)})]),/格式不符/);
  assert.deepEqual(observedMarkets({...fixture,start:date(6,1)},{total:225},'international','pinnacle',date(6,2)),[]);
});

test('箱內清單取賽前的全場主盤，保留明確鎖盤，可重複匯入也能驗證衍生總分', async t => {
  const root = await mkdtemp(join(tmpdir(),'nba-market2-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const selection = (name,up,down) => ({name,currentpriceup:String(up),currentpricedown:String(down)});
  const market = {name:'[總分]大小 224.5',ismainline:true,is4inrunning:false,idfobolifestate:'O',istradable:true,
    selections:[selection('大 224.5',4,5),selection('小 224.5',3,4)]};
  const event = {tournamentname:'美國職籃\r',idfoeventtype:'MATCH',idfoevent:'42.1',tsstart:fixture.start,
    participantname_away:'洛杉磯湖人',participantname_home:'奧克拉荷馬雷霆',markets:[market,{...market,ismainline:false}]};
  const result = taiwanObservations([event,{...event,idfoeventtype:'OUTRIGHT'}],'2026-12-07',date(6,4));
  assert.equal(result.length,1);
  assert.deepEqual([result[0].line,result[0].prices,result[0].status],[224.5,{over:1.8,under:1.75},'available']);
  assert.deepEqual(taiwanObservations([event],'2026-12-07',date(8)),[]);
  assert.equal(taiwanObservations([{...event,istradable:false}],'2026-12-07',date(6))[0].status,'suspended');
  await storeLineObservations(root,season,[observation(1)]);
  await writeFile(join(root,'today.json'),JSON.stringify({leagues:[{id:'nba',games:[fixture]}]}));
  const input = join(root,'sample.jsonl');
  await writeFile(input,JSON.stringify({type:'request',http:200})+'\n'+JSON.stringify(result[0])+'\n');
  assert.deepEqual(await importTaiwanLines(root,input),{observations:1,games:1});
  const directory = join(root,'nba-line-snapshots');
  await cp(directory,join(root,'previous'),{recursive:true});
  await importTaiwanLines(root,input);
  for (const filename of ['2026.json','2026-totals.json']) {
    assert.equal(await readFile(join(directory,filename),'utf8'),await readFile(join(root,'previous',filename),'utf8'));
  }
  assert.deepEqual(JSON.parse(await readFile(join(directory,'2026-totals.json'))).games[fixtureKey],{taiwan:224.5,international:225.5});
  await verifyStoredLineObservations(root,season);
  await writeFile(input,JSON.stringify({...result[0],home:'波士頓塞爾提克'}));
  await assert.rejects(importTaiwanLines(root,input),/找不到明確的賽程/);
});

test('大小、首節分差與最高分節只採開賽前分節，含延長的分數只進全場合計', () => {
  const rows = Array.from({length:8},(_,i) => game(i+1,[22,26,20,20,8],[24,22,20,22,4]));
  rows.push(game(29,[60,40,10,0],[40,40,40,10]));
  for (const row of rows) Object.assign(row,{race:[null,null,null],teamShots:[null,null]});
  const archive = {schema:1,players:{},games:Object.fromEntries(rows.map((row,i) => [String(i),row])),
    updatedAt:'2026-12-07T16:05:00Z'};
  const page = ui.content({...lineupGame,odds:{taiwan:{total:188}}},archive,{},{},['客隊','主隊']).periods;
  const group = key => page.match(new RegExp('nba-market-score-' + key + '[^>]*>([\\s\\S]*?)</section>'))[1];
  assert.doesNotMatch(group('full'),/本場門檻|等於門檻/);
  assert.match(group('full'),/平均（分）<\/th><td>188\.0<\/td><td>188\.0/);
  assert.match(group('half'),/平均（分）<\/th><td>94.0<\/td><td>94.0/);
  assert.match(group('first'),/平均（分）<\/th><td>46.0<\/td><td>46.0/);
  assert.match(group('margin'),/落後 1–2 分（場）<\/th><td>8<\/td><td>0/);
  assert.match(group('highest'),/第2節<\/th><td>8<\/td><td>8/);
  assert.doesNotMatch(page,/12\/08 00:05 更新/);
  const small = ui.content(lineupGame,{...archive,games:{1:rows[0]}},{},{},['客隊','主隊']).periods;
  assert.match(small,/平均（分）<\/th><td>累積中/);
});
