import test from 'node:test';
import assert from 'node:assert/strict';
import {cp, mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nbaSummaryUrl, parseNbaTipoff, tipoffCandidates, verifyTipoff} from './nba-tipoff.mjs';
import {build, commitPlan, verify} from './build-phase1.mjs';
import '../assets/nba-tabs.js';
import historicalArchive from './fixtures/nba-tipoff-audit-20261206.json' with {type:'json'};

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
  assert.deepEqual(game.quarterTotals,[29,3,6,4]);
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
  assert.equal(substitute.label,'本季常跳球員');
  assert.equal(substitute.id,'93');
  assert.equal(ui.openStats(rows,archive,center,[{name:center.center,status:'停賽'},{name:'另一位中鋒',status:'停賽'}]).jumper,null);
  const tied = ui.openStats(rows,archive,null,[]).goalPlayers;
  assert.deepEqual(new Set(tied.rows.map(row => row.join('/'))),new Set(['91/1','93/1']));
});

function jumperArchive(jumps) {
  const input = fixture();
  const {game} = parseNbaTipoff(input.summary,input.event);
  return {schema:1,players:{91:'Test Primary',92:'Test Opponent',93:'Test Backup',94:'Test Center'},
    games:Object.fromEntries(jumps.map((id,i) => [i,{...game,start:new Date(Date.parse(start)-i*86400000).toISOString(),
      tip:id ? [i % 2,id,'92'] : null}]))};
}

const jumperNames = {91:'主跳甲',92:'對手中鋒',93:'次常乙',94:'先發中鋒丙'};
const rankedArchive = jumperArchive(['93','93','93','93','93','91','91','91','91','91','91']);
const starterNames = ['球員一','球員二','球員三','球員四'];
function jumperAlerts(archive, injuries = [], lineup = null, options) {
  const game = {away:{key:'ATL'},home:{key:'BOS'},pregame:{sides:[{injuries:{value:injuries}}],
    lineup:{teams:[lineup]}}};
  return [...ui.content(game,archive,{},jumperNames,['老鷹','塞爾提克'],options).open.matchAll(
    /<p class="nba-jumper-alert">([^]*?)<\/p>/g)].map(([,text]) => text.replace(/<[^>]+>/g,' '));
}

test('本季場次優先，再比近十場及最後一次，缺跳球的比賽只占近十場的時間窗', () => {
  const orders = [
    [['93','93','93','93','93','93','91','91','91','91','91','91','91'],'91','93',7,6],
    [['91','93','93','93','93','93',null,null,null,null,'91','91','91','91'],'93','91',5,5],
    [['91','93',null,'93',null,'91'],'91','93',2,2],
    [['91','93','93',null,null,null,null,null,null,null,'91'],'93','91',2,2],
  ];
  for (const [jumps,first,second,firstTotal,secondTotal] of orders) {
    const archive = jumperArchive(jumps);
    const {primary,backup,tip} = ui.openStats(ui.teamGames(archive,'ATL'),archive,null,[]);
    assert.deepEqual([primary.id,backup.id,primary.rate.y,backup.rate.y],[first,second,firstTotal,secondTotal]);
    assert.equal(primary.rate.x,jumps.filter((id,i) => id === first && i % 2 === 0).length);
    assert.equal(backup.rate.x,jumps.filter((id,i) => id === second && i % 2 === 0).length);
    assert.equal(tip.missing,jumps.filter(id => id === null).length);
  }
});

test('主跳缺陣、出賽成疑及各種停賽提示五場以上次常的開場球權場次', () => {
  for (const [status,reason] of [['缺陣','缺陣'],['出賽待定','出賽成疑'],['出賽機率低','出賽成疑'],
    ['停賽','缺陣'],['禁賽','缺陣'],['停權','缺陣']]) {
    const alerts = jumperAlerts(rankedArchive,[{name:'Test Primary',status}]);
    assert.equal(alerts.length,1,status);
    assert.ok(alerts[0].includes(`主跳主跳甲本場${reason}，次常跳球的是次常乙，本季跳 5 場，拿到 3 次開場球權`),status);
  }
  assert.match(jumperAlerts(rankedArchive,[{name:'主跳甲',status:'缺陣'}])[0],/本場缺陣/);
});

test('跳球傷兵示範切換提示，底下的場次仍取自歷史資料', () => {
  assert.deepEqual(jumperAlerts(rankedArchive),[]);
  for (const [simulatedInjury,reason] of [['缺陣','缺陣'],['出賽待定','出賽成疑']]) {
    const [alert] = jumperAlerts(rankedArchive,[],null,{simulatedInjury});
    assert.match(alert,new RegExp(`主跳主跳甲本場${reason}，次常跳球的是次常乙，本季跳 5 場，拿到 3 次開場球權`));
  }
});

test('次常低於門檻顯示累積中，無次常時直接說明，無主跳時不提示', () => {
  const injuries = [{name:'Test Primary',status:'缺陣'}];
  const [small] = jumperAlerts(jumperArchive(['91','93','91',null]),injuries);
  assert.match(small,/次常乙，本季跳球紀錄累積中/);
  assert.doesNotMatch(small,/%|拿到/);
  assert.match(jumperAlerts(jumperArchive(['91',null]),injuries)[0],/本季沒有其他人跳過球/);
  assert.deepEqual(jumperAlerts(jumperArchive([null]),injuries),[]);
});

test('完整確認先發五人沒有主跳時提示未先發，傷兵狀態優先', () => {
  const lineup = {players:[...starterNames,'Test Backup'],confirmed:true};
  const [notice] = jumperAlerts(rankedArchive,[],lineup);
  assert.match(notice,/主跳主跳甲本場沒有先發，次常跳球的是次常乙/);
  assert.doesNotMatch(notice,/缺陣|出賽成疑/);
  const [out] = jumperAlerts(rankedArchive,[{name:'Test Primary',status:'缺陣'}],lineup);
  assert.match(out,/本場缺陣/);
  assert.doesNotMatch(out,/沒有先發/);
  assert.deepEqual(jumperAlerts(rankedArchive,[],{...lineup,players:starterNames}),[]);
});

test('確認先發中鋒不同時使用該人的紀錄，涵蓋主跳也先發、次常與零場', () => {
  const lineup = {players:[...starterNames.slice(1),'Test Primary','Test Backup'],center:'Test Backup',confirmed:true};
  const [inFive] = jumperAlerts(rankedArchive,[],lineup);
  assert.match(inFive,/本季主跳是主跳甲。.*確認先發中鋒（次常乙）跳球，本季跳 5 場，拿到 3 次開場球權/);
  const noPrimary = {...lineup,players:[...starterNames,'Test Backup']};
  const [different] = jumperAlerts(rankedArchive,[],noPrimary);
  assert.match(different,/沒有先發.*次常跳球的是次常乙.*較可能由確認先發中鋒（次常乙）跳球/);
  assert.equal(different.match(/本季跳 5 場/g).length,1);
  const [small] = jumperAlerts(jumperArchive(['91','93','91']),[],lineup);
  assert.match(small,/中鋒（次常乙）跳球，本季跳球紀錄累積中/);
  const unknown = {...lineup,players:[...starterNames,'Test Center'],center:'Test Center',centerId:'94'};
  const [zero] = jumperAlerts(jumperArchive(['91',null]),[],unknown);
  assert.match(zero,/本季沒有其他人跳過球.*中鋒（先發中鋒丙）跳球，本季跳球紀錄累積中/);
  assert.doesNotMatch(zero,/拿到|[a-z]/i);
});

test('可能出賽或可出賽且沒有確認先發時不提醒，出賽待定以傷兵名單為準', () => {
  const lineup = {players:[...starterNames,'Test Backup'],center:'Test Backup',confirmed:false};
  for (const injuries of [[],[{name:'Test Primary',status:'可能出賽'}],[{name:'Test Primary',status:'可出賽'}]]) {
    assert.deepEqual(jumperAlerts(rankedArchive,injuries,lineup),[]);
  }
  const unchanged = [{name:'Test Primary',status:'出賽待定'}];
  const alerts = jumperAlerts(rankedArchive,unchanged,lineup);
  assert.deepEqual(unchanged,[{name:'Test Primary',status:'出賽待定'}]);
  assert.equal(alerts.length,1);
  assert.match(alerts[0],/出賽成疑/);
  assert.doesNotMatch(alerts[0],/沒有先發/);
});

test('預覽開局存檔符合格式，已對帳的跳球與首分球員有中文姓名', async () => {
  const archive = await data('nba-tipoff/2026.json');
  const names = await data('nba-tipoff/player-names.json');
  verifyTipoff(archive,2026);
  assert.ok(Object.values(names).every(name => !/[a-z]/i.test(name)));
  const games = Object.entries(archive.games).filter(([,game]) => Date.parse(game.start) <= Date.parse('2026-12-06T03:00Z'));
  const knownPlayers = new Set(games.flatMap(([,g]) => [...(g.tip?.slice(1) ?? []),g.firstScore?.[1],g.firstGoal?.[1]]).filter(Boolean));
  assert.ok([...knownPlayers].every(id => names[id]));
});

test('固定存檔能重算舊 328 場與補登兩場，跳球的 324 場可逐一對帳', () => {
  verifyTipoff(historicalArchive,2026);
  const games = Object.entries(historicalArchive.games);
  const original = games.filter(([id]) => id !== '401909453');
  assert.equal(original.length,328);
  const delayed = ['401909941','401910021'];
  assert.equal(original.filter(([id,g]) => g.tip && !delayed.includes(id)).length,322);
  assert.ok(delayed.every(id => historicalArchive.games[id].tip));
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
    const invalid = structuredClone(historicalArchive);
    invalid.games['401909453'].parity[0] = 7;
    verifyTipoff(invalid,2026);
  },/401909453/);
});

test('分頁有內容才出現，支援直連，顯示中文、逐欄場次、近況單雙與小樣本規則', async () => {
  const archive = historicalArchive;
  const catalog = (await data('team-names.json')).nba;
  const names = await data('nba-tipoff/player-names.json');
  const game = {away:{key:'LAL'},home:{key:'OKC'}};
  const panels = ui.content(game,archive,catalog,names,['湖人','雷霆']);
  const html = ui.layout({...panels,lineup:'先發陣容',live:''},'#tab-open');
  assert.match(html,/role="tablist"/);
  assert.match(html,/aria-controls="tab-open" aria-selected="true" tabindex="0"/);
  assert.match(html,/id="tab-lineup"[^>]+ hidden/);
  assert.doesNotMatch(html,/tab-live|即將推出|資料來源|ESPN|Pinnacle|BETBY|贏|穩|賺|優勢|獲利/);
  assert.doesNotMatch(panels.open,/<time[^>]*>\d\d\/\d\d \d\d:\d\d 更新<\/time>/);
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
  assert.deepEqual(requests.toSorted(),['101','102','103']);
  await cp(dataDir,baseline,{recursive:true});
  fail = false;
  assert.deepEqual((await run()).nbaTipoff,{requested:2,added:2,failed:[]});
  assert.deepEqual(requests.toSorted(),['101','102','102','103','103']);
  assert.equal(await commitPlan({dataDir,baselineDir:baseline,now:new Date(stamp)}),'full');
  await verify(dataDir);
  const saved = JSON.parse(await readFile(join(dataDir,'nba-tipoff','2026.json'),'utf8'));
  assert.deepEqual(Object.keys(saved.games),['101','102','103']);
});
