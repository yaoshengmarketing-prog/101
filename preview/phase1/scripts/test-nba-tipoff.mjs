import test from 'node:test';
import assert from 'node:assert/strict';
import {cp, mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nbaSummaryUrl, parseNbaTipoff, tipoffCandidates, verifyTipoff} from './nba-tipoff.mjs';
import {build, commitPlan, verify} from './build-phase1.mjs';
import '../assets/nba-tabs.js';

const ui = globalThis.Phase1NbaTabs;
const start = '2026-12-01T01:00Z';
const stamp = '2026-12-01T05:00:00Z';
const complete = {type:{name:'STATUS_FINAL',state:'post',completed:true}};
const season = {type:2,year:2027};
const players = ['91','92'];
const data = name => readFile(new URL('../data/' + name,import.meta.url),'utf8').then(JSON.parse);

function fixture(id = '101') {
  const event = {id,start,season:2026,teams:['ATL','BOS']};
  const periods = [[12,3,6,0,3],[17,0,0,4,2]];
  const competitors = ['away','home'].map((homeAway,i) => ({
    homeAway,id:String(i+1),team:{id:String(i+1),abbreviation:event.teams[i]},score:String(periods[i].reduce((a,b) => a+b)),
    linescores:periods[i].map(displayValue => ({displayValue:String(displayValue)})),
  }));
  const plays = [];
  const points = [0,0];
  function shot(period,clock,side,value,attempted = value) {
    points[side] += value;
    plays.push({period:{number:period},clock:{displayValue:clock},sequenceNumber:String(plays.length+6),
      awayScore:points[0],homeScore:points[1],shootingPlay:true,scoringPlay:value > 0,scoreValue:value,
      pointsAttempted:attempted,type:{text:attempted === 1 ? 'Free Throw' : 'Jump Shot'},
      team:{id:String(side+1)},participants:[{athlete:{id:players[side]}}]});
  }
  shot(1,'11:54',0,1);
  shot(1,'11:40',0,0,3);
  shot(1,'11:20',1,2);
  for (const [i,n] of [3,3,2,3].entries()) shot(1,'10:' + String(50-i).padStart(2,'0'),0,n);
  for (const [i,n] of [3,3,3,3,3].entries()) shot(1,'8:' + String(50-i).padStart(2,'0'),1,n);
  shot(2,'9:40',0,3);
  shot(3,'8:40',0,3);
  shot(3,'7:25',0,3);
  shot(4,'5:40',1,2);
  shot(4,'0.9',1,2);
  shot(5,'4:05',0,3);
  shot(5,'2:00',1,2);
  // 補登開場跳球跟同場後續跳球故意放在最後，且補登序號大於後續事件。
  plays.push({period:{number:1},clock:{displayValue:'12:00'},sequenceNumber:'90',
    awayScore:0,homeScore:0,type:{text:'Jumpball'},team:{id:'1'},participants:[players[1],players[0],players[0]].map(id => ({athlete:{id}}))});
  plays.push({...plays.at(-1),clock:{displayValue:'9:00'},sequenceNumber:'91',team:{id:'2'}});
  const competition = {id,date:start,status:complete,competitors};
  const summary = {header:{id,season,competitions:[competition]},boxscore:{players:competitors.map((team,i) => ({
    team:team.team,statistics:[{athletes:[{athlete:{id:players[i],displayName:i ? '測試中鋒乙' : '測試中鋒甲'}}]}],
  }))},plays};
  return {event,summary,board:{id,date:start,season,status:complete,competitions:[competition]}};
}

test('例行賽判定排除熱身、季後、取消、未結束及不列戰績的盃賽決賽', () => {
  const {event,board} = fixture();
  const cup = {...board,id:'102',competitions:[{...board.competitions[0],notes:[{headline:'NBA Cup - Championship'}]}]};
  const live = {...board,id:'103',competitions:[{...board.competitions[0],status:{type:{state:'in'}}}]};
  const cancelled = {...board,id:'104',competitions:[{...board.competitions[0],status:{type:{...complete.type,name:'STATUS_CANCELED'}}}]};
  const postseason = {...board,id:'105',season:{...season,type:3}};
  const exhibition = {...board,id:'106',season:{...season,type:1}};
  assert.deepEqual(tipoffCandidates({events:[board,cup,live,cancelled,postseason,exhibition]}),[event]);
});

test('補登跳球、罰球首分、第一個運動戰進球、投失首投、跨過門檻、延長賽尾分與單雙', () => {
  const {event,summary} = fixture();
  const {game} = parseNbaTipoff(summary,event);
  assert.deepEqual(game.tip,[0,'91','92']);
  assert.deepEqual(game.firstScore,[0,'91']);
  assert.deepEqual(game.firstGoal,[1,'92']);
  assert.equal(game.firstShot,false);
  assert.deepEqual(game.teamShots,[false,true]);
  assert.deepEqual(game.race,[0,1,0]);
  assert.equal(game.lastScore,1);
  assert.deepEqual(game.totals,[[24,15,6],[23,17,4]]);
  assert.deepEqual(game.parity,[1,0,0,1]);
  assert.deepEqual(game.lead,[10,5]);

  const staleScore = structuredClone(summary);
  staleScore.plays[4].awayScore += 3; // 舊的累計比分，但逐球加總與節比分吻合。
  assert.deepEqual(parseNbaTipoff(staleScore,event).game,game);
});

test('單欄缺值獨立計數，首投未知不等於投失', () => {
  const {event,summary} = fixture();
  const completeGame = parseNbaTipoff(summary,event).game;
  summary.plays.at(-2).participants.pop();
  delete summary.plays[1].team;
  const {game,players} = parseNbaTipoff(summary,event);
  assert.equal(game.tip,null);
  assert.equal(game.tipMissing,'participants');
  assert.equal(game.firstShot,null);
  assert.deepEqual(game.teamShots,[null,null]);
  for (const field of ['firstScore','firstGoal','race','lastScore','periods','parity','lead']) {
    assert.deepEqual(game[field],completeGame[field],field);
  }
  const archive = {players,games:{one:game,two:completeGame,three:{...completeGame,firstScore:null}}};
  const rows = ui.teamGames(archive,'ATL');
  const stats = ui.openStats(rows,archive,null,[]);
  assert.deepEqual(stats.tip,{x:2,y:2,missing:1});
  assert.deepEqual(stats.first,{x:2,y:2,missing:1});
  assert.deepEqual(stats.afterTip,{x:1,y:1,missing:1});
  assert.deepEqual(stats.firstGoal,{x:0,y:3,missing:0});
  assert.deepEqual(stats.teamShot,{x:0,y:2,missing:1});
  assert.deepEqual(stats.gameShot,{x:0,y:2,missing:1});
  assert.deepEqual(stats.last,{x:0,y:3,missing:0});
  assert.deepEqual(stats.races,[{x:3,y:3,missing:0},{x:0,y:3,missing:0},{x:3,y:3,missing:0}]);

  const missingPlay = structuredClone(summary);
  missingPlay.plays.splice(13,1);
  const partial = parseNbaTipoff(missingPlay,event).game;
  assert.equal(partial.lead,null);
  assert.equal(partial.lastScore,1);
});

test('優先使用有確認位置的中鋒，缺陣及停賽者排除，首分與首球並列全列', () => {
  const input = fixture();
  const {game,players} = parseNbaTipoff(input.summary,input.event);
  const later = {...game,start:'2026-12-02T01:00Z',tip:[0,'93','92'],firstScore:[0,'93'],firstGoal:[0,'93']};
  const archive = {players:{...players,93:'另一位中鋒'},games:{a:game,b:later,c:{...game,firstGoal:[0,'91']}}};
  const rows = ui.teamGames(archive,'ATL');
  const center = {center:'測試中鋒甲',centerId:'91',players:['測試中鋒甲'],confirmed:true};
  assert.equal(ui.openStats(rows,archive,center,[]).jumper.label,'確認先發中鋒');
  assert.equal(ui.openStats(rows,archive,{...center,confirmed:false},[]).jumper.id,'91');
  const substitute = ui.openStats(rows,archive,center,[{name:center.center,status:'缺陣'}]).jumper;
  assert.equal(substitute.label,'近期最常跳球的球員');
  assert.equal(substitute.id,'93');
  assert.equal(ui.openStats(rows,archive,center,[{name:center.center,status:'停賽'},{name:'另一位中鋒',status:'停賽'}]).jumper,null);
  const tied = ui.openStats(rows,archive,null,[]).goalPlayers;
  assert.deepEqual(new Set(tied.rows.map(row => row.join('/'))),new Set(['91/1','93/1']));
});

test('整季存檔能重算舊 328 場與補登兩場，跳球的 324 場可逐一對帳', async () => {
  const archive = await data('nba-tipoff/2026.json');
  const names = await data('nba-tipoff/player-names.json');
  verifyTipoff(archive,2026);
  assert.ok(Object.values(names).every(name => !/[a-z]/i.test(name)));
  const games = Object.entries(archive.games).filter(([,game]) => Date.parse(game.start) <= Date.parse('2026-12-06T03:00Z'));
  const knownPlayers = new Set(games.flatMap(([,g]) => [...(g.tip?.slice(1) ?? []),g.firstScore?.[1],g.firstGoal?.[1]]).filter(Boolean));
  assert.ok([...knownPlayers].every(id => names[id]));
  const original = games.filter(([id]) => id !== '401909453');
  assert.equal(original.length,328);
  const delayed = ['401909941','401910021'];
  assert.equal(original.filter(([id,g]) => g.tip && !delayed.includes(id)).length,322);
  assert.ok(delayed.every(id => archive.games[id].tip));
  assert.equal(original.filter(([,g]) => g.tip).length,324);
  assert.deepEqual(games.filter(([,g]) => !g.tip).map(([id,g]) => [id,g.tipMissing]),[
    ['401909892','participants'],['401909934','participants'],['401910045','event'],['401910062','event'],
  ]);
  for (const key of ['firstScore','firstGoal','lastScore','firstShot']) {
    assert.ok(games.every(([,game]) => game[key] !== null),key);
  }
  assert.ok(games.every(([,game]) => game.teamShots.every(shot => shot !== null)));
  assert.deepEqual(games.filter(([,game]) => game.race.includes(null)).map(([id,game]) => [id,game.race]),[
    ['401910021',[0,0,null]],
  ]);
  assert.equal(games.filter(([,g]) => g.lead === null).length,1);
  assert.throws(() => {
    const invalid = structuredClone(archive);
    invalid.games['401909453'].parity[0] = 7;
    verifyTipoff(invalid,2026);
  },/401909453/);
});

test('分頁有內容才出現，支援直連，顯示中文、逐欄場次、近況單雙與小樣本規則', async () => {
  const archive = await data('nba-tipoff/2026.json');
  const catalog = (await data('team-names.json')).nba;
  const names = await data('nba-tipoff/player-names.json');
  const game = {away:{key:'LAL'},home:{key:'OKC'}};
  const panels = ui.content(game,archive,catalog,names,['湖人','雷霆']);
  const html = ui.layout({...panels,lineup:'先發陣容',live:''},'#tab-open');
  assert.match(html,/role="tablist"/);
  assert.match(html,/aria-controls="tab-open" aria-selected="true" tabindex="0"/);
  assert.match(html,/id="tab-lineup"[^>]+ hidden/);
  assert.doesNotMatch(html,/tab-live|即將推出|資料來源|ESPN|Pinnacle|BETBY|贏|穩|賺|優勢|獲利/);
  assert.match(panels.open,/<time[^>]*>\d\d\/\d\d \d\d:\d\d 更新<\/time>/);
  const rows = ui.teamGames(archive,'LAL');
  const stats = ui.openStats(rows,archive,null,[]);
  for (const {x,y} of [stats.tip,stats.first,stats.firstGoal,stats.teamShot,stats.gameShot,...stats.races,stats.last]) {
    assert.ok(panels.open.includes(`>${x}/${y}<`));
  }
  assert.match(panels.recent,/\d+–\d+<\/strong><small[^>]*>[單雙]<\/small>/);
  assert.match(panels.periods,/總分單雙.*單占 \d+%/s);
  assert.match(panels.periods,/最大領先分布（場數）/);
  assert.match(panels.periods,/17\.5/);
  assert.doesNotMatch(ui.layout({lineup:'既有陣容'},'#tab-open'),/role="tablist"|role="tab"/);
  assert.equal(ui.layout({},'#tab-open'),'');
  const small = ui.content(game,{...archive,games:{'401910081':archive.games['401910081']}},catalog,names,['湖人','雷霆']);
  assert.match(small.open,/累積中/);
  assert.doesNotMatch(small.open,/%/);
});

test('既有批次共用賽程，完賽只抓新編號，重試後增量檔可觸發發布規劃', async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'nba-tipoff-batch-'));
  const baseline = await mkdtemp(join(tmpdir(),'nba-tipoff-baseline-'));
  t.after(() => Promise.all([dataDir,baseline].map(path => rm(path,{recursive:true,force:true}))));
  const one = fixture('101'), two = fixture('102'), three = fixture('103');
  const inputs = [one,two,three];
  const requests = [];
  let boards = [one.board];
  let fail = false;
  const fetcher = async url => {
    if (url.includes('/nba/scoreboard?')) return Response.json({events:boards}); // 跨日及月查詢回傳重複賽事。
    if (url.includes('/scoreboard?')) return Response.json({events:[]});
    const found = inputs.find(({event}) => url === nbaSummaryUrl(event.id));
    if (found) {
      requests.push(found.event.id);
      if (fail) return new Response(null,{status:503});
      return Response.json(found.summary);
    }
    return new Response(null,{status:503});
  };
  const run = () => build({dataDir,fetcher,now:new Date(stamp),interval:0});
  const first = await run();
  assert.deepEqual(first.nbaTipoff,{requested:1,added:1,failed:[]});
  assert.deepEqual(requests,['101']);
  assert.deepEqual((await run()).nbaTipoff,{requested:0,added:0,failed:[]});
  assert.deepEqual(requests,['101']);
  boards = [one.board,two.board,three.board];
  fail = true;
  assert.equal((await run()).nbaTipoff.failed.length,2);
  assert.deepEqual(requests.toSorted(),['101','102','102','103','103']);
  await cp(dataDir,baseline,{recursive:true});
  fail = false;
  assert.deepEqual((await run()).nbaTipoff,{requested:2,added:2,failed:[]});
  assert.equal(await commitPlan({dataDir,baselineDir:baseline,now:new Date(stamp)}),'full');
  await verify(dataDir);
  const saved = JSON.parse(await readFile(join(dataDir,'nba-tipoff','2026.json'),'utf8'));
  assert.deepEqual(Object.keys(saved.games),['101','102','103']);
});
