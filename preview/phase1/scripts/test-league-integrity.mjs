import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build, commitPlan, phase1Requester, verify} from './build-phase1.mjs';
import {auditLeagueIntegrity, checkLeagueIntegrities} from './check-league-integrity.mjs';
import {sweepHockeyHistory} from './hockey-history.mjs';
import {leagueResultFields, readEspnResultStandings} from './league-integrity-standings.mjs';
import {leagueScoreboard, readResultFile, resultLeagues, saveNflResults, scoreboardResults} from './league-scoreboard-history.mjs';
import {recentResultStart} from './match-integrity.mjs';
import {repairNbaTipoff, tipoffScore} from './nba-tipoff.mjs';
import {easternDay} from './sports.mjs';
import catalog from '../data/team-names.json' with {type:'json'};

const now = new Date('2026-12-07T06:23:00Z');
const stamp = now.toISOString();
const final = {name:'STATUS_FINAL',state:'post',completed:true,shortDetail:'Final'};
const live = {name:'STATUS_IN_PROGRESS',state:'in',completed:false};
const date = '2026-12-01T02:00:00Z'; // 美東 11/30，台北 12/01
const old = '2026-11-19T02:00:00Z';
const log = () => {};
const unavailable = () => new Response(null,{status:503});
const keys = id => Object.keys(catalog[id]);
const ids = ['nba','nfl','nhl'];
const nhlId = id => 2026020000 + Number(id);

function event(id,sport,{start = date,score = [12,10],type = final,stage = 2,teams = keys(sport).slice(0,2),
  endDate,headline} = {}) {
  const season = {type:stage,year:sport === 'nfl' ? 2026 : 2027};
  const competitors = teams.map((key,i) => {
    const id = catalog[sport][key].espnId ?? String(keys(sport).indexOf(key)+1);
    const last = sport === 'nhl' && /\/(SO|OT)/.test(type.shortDetail) ? Math.min(...score) : score[i];
    const periods = sport === 'nhl' ? [last,0,0] : [score[i],0,0,0];
    return {id,team:{id,abbreviation:key,displayName:key},homeAway:i ? 'home' : 'away',score:String(score[i]),
      linescores:periods.map((value,i) => ({value,period:i+1}))};
  });
  return {id,date:start,season,status:{type},competitions:[{id,date:start,status:{type},competitors,endDate,
    notes:headline ? [{headline}] : []}]};
}

const teamCodes = event => event.competitions[0].competitors.map(row => row.team.abbreviation);
const officialGame = row => ({
  id:nhlId(row.id), season:20262027, startTimeUTC:row.date, venueTimezone:'America/New_York', gameType:row.season.type,
  gameState:row.status.type.completed ? 'OFF' : 'LIVE',
  gameOutcome:{lastPeriodType:row.status.type.shortDetail?.split('/')[1] ?? 'REG'},
  ...Object.fromEntries(row.competitions[0].competitors.map(({team,score,homeAway}) =>
    [homeAway + 'Team',{abbrev:team.abbreviation,score:Number(score)}]))
});
const scoreboard = (games,id) => scoreboardResults({events:games},resultLeagues[id],0,+now);
const fetchRequest = fetcher => phase1Requester(fetcher,stamp,[],0);

function totals(sport,games) {
  return keys(sport).map(key => {
    const row = {wins:0,losses:0,ties:0,gamesPlayed:0,otLosses:0,shootoutLosses:0,pointsFor:0,pointsAgainst:0};
    for (const game of games) {
      const i = teamCodes(game).indexOf(key);
      if (i < 0) continue;
      const [first,second] = game.competitions[0].competitors.map(row => Number(row.score));
      const [scored,allowed] = i ? [second,first] : [first,second];
      row.gamesPlayed++;
      row.pointsFor += scored;
      row.pointsAgainst += allowed;
      if (scored === allowed) row.ties++;
      else if (scored > allowed) row.wins++;
      else if (sport === 'nhl' && /\/(SO|OT)/.test(game.status.type.shortDetail)) {
        row.otLosses++;
        if (/\/SO/.test(game.status.type.shortDetail)) row.shootoutLosses++;
      } else row.losses++;
    }
    return {key,...row};
  });
}

function espnTable(id,stats,season = 2026) {
  const year = season + Number(id !== 'nfl');
  return {season:{year,startDate:`${season}-08-01T00:00Z`,endDate:`${season+1}-06-01T00:00Z`},
    children:[{standings:{entries:stats.map(({key,...row}) => ({
      team:{id:catalog[id][key].espnId ?? key,abbreviation:key,displayName:key},
      stats:Object.entries(row).map(([name,value]) => ({name,value}))
    }))}}]};
}

function referenceResponse(id,rows) {
  if (id === 'nfl') return Response.json({competitions:[{id:352,seasons:[{num:101,name:'2026/2027'}]}],
    standings:[{competitionId:352,stageNum:2,seasonNum:101,rows:rows.map(row => ({
      competitor:{symbolicName:catalog.nfl[row.key].scores365 ?? row.key},gamePlayed:row.gamesPlayed,
      gamesWon:row.wins,gamesLost:row.losses,gamesEven:row.ties,for:row.pointsFor,against:row.pointsAgainst
    }))}]});
  if (id === 'nhl') return Response.json({standings:rows.map(row => ({seasonId:20262027,gameTypeId:2,
    teamAbbrev:{default:row.key},gamesPlayed:row.gamesPlayed,wins:row.wins,losses:row.losses,
    otLosses:row.otLosses,shootoutLosses:row.shootoutLosses,goalFor:row.pointsFor,goalAgainst:row.pointsAgainst}))});
  return new Response('<title>NBA Standings 2026-27</title>' + rows.map(row => '<tr class="TableBase-bodyTr">' +
    '<td>1</td><td class="TeamName"><a href="/nba/teams/' + row.key + '/team">' + row.key +
    '</a></td><td>' + row.wins + '</td><td>' + row.losses + '</td></tr>').join(''));
}

function brResponse(rows) {
  return new Response('<title>2026-27 NBA Season Summary</title>' + ['team','opponent'].map(side =>
    `<table id="totals-${side}">` + rows.map(row => `<tr><td><a href="/teams/${row.key}/2027.html">${row.key}</a></td>` +
      `<td data-stat="g">${row.gamesPlayed}</td>` + (side === 'team' ?
        `<td data-stat="pts">${row.pointsFor}</td>` : `<td data-stat="opp_pts">${row.pointsAgainst}</td>`) +
      '</tr>').join('') + '</table>').join(''));
}

function stub(boards, expected = boards, {down, referenceDown, wrongSummary, espnSeasons, br, requests = []} = {}) {
  return async url => {
    requests.push(url);
    const parsed = new URL(url);
    const id = parsed.pathname.split('/').at(-2);
    if (parsed.hostname === 'site.api.espn.com' && parsed.pathname.endsWith('/scoreboard') && ids.includes(id)) {
      if (down === id) throw new DOMException('timeout','TimeoutError');
      const page = parsed.searchParams.get('dates');
      return Response.json({events:(boards[id] ?? []).filter(game => easternDay(game.date).replaceAll('-','').startsWith(page))});
    }
    if (parsed.hostname === 'site.api.espn.com' && parsed.pathname.endsWith('/standings') && ids.includes(id)) {
      return Response.json(espnSeasons?.(id,parsed) ?? espnTable(id,totals(id,expected[id] ?? [])));
    }
    if (parsed.hostname === 'site.api.espn.com' && parsed.pathname.endsWith('/summary') && id === 'nba') {
      const game = (wrongSummary ?? boards.nba ?? []).find(row => row.id === parsed.searchParams.get('event'));
      return game ? Response.json({header:{season:game.season,competitions:game.competitions}}) : unavailable();
    }
    if (url.includes('365scores.com') && parsed.pathname.includes('standings')) {
      return referenceDown === 'nfl' ? unavailable() : referenceResponse('nfl',totals('nfl',expected.nfl ?? []));
    }
    if (url.includes('cbssports.com/nba/standings')) {
      return referenceDown === 'nba' ? unavailable() : referenceResponse('nba',totals('nba',expected.nba ?? []));
    }
    if (url.includes('basketball-reference.com/leagues/NBA_2027.html')) {
      return brResponse(totals('nba',br ?? expected.nba ?? []));
    }
    if (url.includes('api-web.nhle.com/v1/standings')) {
      return referenceDown === 'nhl' ? unavailable() : referenceResponse('nhl',totals('nhl',expected.nhl ?? []));
    }
    if (url.includes('api-web.nhle.com/v1/schedule/')) {
      const first = parsed.pathname.split('/').at(-1);
      const games = (boards.nhl ?? []).filter(game => {
        const offset = (Date.parse(easternDay(game.date)) - Date.parse(first)) / 86400000;
        return offset >= 0 && offset < 7;
      }).map(officialGame);
      return Response.json({regularSeasonStartDate:'2026-09-30',gameWeek:[{date:first,games}]});
    }
    return unavailable();
  };
}

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(),'phase1-integrity-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  return dir;
}

const fileFor = (dir,id) => join(dir,id === 'nhl' ? 'hockey-history.json' : `${id === 'nba' ? 'nba-tipoff' : 'nfl-history'}/2026.json`);
async function repair(dir,id,games,request) {
  if (id === 'nfl') return saveNflResults(dir,2026,games.filter(game => game.status === 'final'));
  if (id === 'nba') return repairNbaTipoff({dataDir:dir,games,request,stamp});
  const file = fileFor(dir,id);
  const {history} = await sweepHockeyHistory(await readResultFile(file),games,request,log);
  if (history) await writeFile(file,JSON.stringify(history));
}
const storedGame = (archive,id,key) =>
  id === 'nba' ? archive.games[key] : id === 'nfl' ? archive['nfl/' + key] : archive.games.find(row => row.id === nhlId(key));
const storedScore = (archive,id,key) => {
  const game = storedGame(archive,id,key);
  return id === 'nba' ? tipoffScore(game) : id === 'nfl' ? game?.score.toReversed() : game?.score;
};

for (const id of ids) {
  test(id + ' 每小時重掃跨美東月界、補場、修正後保留既有欄位，逾時沿用已存比分', async t => {
    const dir = await folder(t);
    const secondStart = '2026-12-02T02:00Z';
    let games = [event('101',id),event('102',id,{start:secondStart,type:live})];
    let lastRequests;
    async function run(down) {
      lastRequests = [];
      const request = fetchRequest(stub({[id]:games},undefined,{down,requests:lastRequests}));
      const recent = await leagueScoreboard(resultLeagues[id],recentResultStart(now),now,request,log);
      await repair(dir,id,recent.games,request);
      return {recent,archive:await readResultFile(fileFor(dir,id))};
    }
    let state = await run();
    assert.ok(lastRequests.some(url => url.includes('dates=202611&limit=500')));
    assert.deepEqual(storedScore(state.archive,id,'101'),[12,10]);
    assert.equal(storedGame(state.archive,id,'102'),undefined);
    storedGame(state.archive,id,'101').priorField = '保留';
    await writeFile(fileFor(dir,id),JSON.stringify(state.archive));
    games = [event('101',id,{score:[11,10]}),event('102',id,{start:secondStart})];
    state = await run();
    assert.deepEqual(storedScore(state.archive,id,'101'),[11,10]);
    assert.deepEqual(storedScore(state.archive,id,'102'),[12,10]);
    assert.equal(storedGame(state.archive,id,'101').priorField,'保留');
    assert.deepEqual(await run(id),{recent:{complete:false,games:[]},archive:state.archive});
  });

  test(id + ' 比對一致、缺一場回掃補齊、無比分可補時回報實際欄位差異', async t => {
    const dir = await folder(t);
    const games = [event('101',id),event('102',id,{start:old})];
    const expected = {[id]:games};
    const run = (boards = expected,options) => auditLeagueIntegrity({dataDir:dir,league:resultLeagues[id],now,log,
      request:fetchRequest(stub(boards,expected,options)),dryRun:true});
    await repair(dir,id,scoreboard(games.slice(0,1),id),fetchRequest(stub(expected)));
    const filled = await run();
    assert.equal(filled.ok,true);
    assert.equal(filled.checked,keys(id).length);
    assert.equal(filled.fieldsChecked,keys(id).length * leagueResultFields[id].length);
    assert.equal(filled.backfilled.length,1);
    assert.ok(filled.initialMismatches.some(row => row.field === 'played' && row.ours === 1 && row.theirs === 2));
    assert.equal(storedGame(await readResultFile(fileFor(dir,id)),id,'102'),undefined);
    const missing = await run({[id]:games.slice(0,1)});
    assert.equal(missing.ok,false);
    assert.equal(missing.missing.length,2);
    assert.ok(missing.mismatches.some(row => row.field === 'pointsFor' && row.theirs === row.ours * 2));
    await repair(dir,id,scoreboard(games,id),fetchRequest(stub(expected)));
    const requests = [];
    const same = await run(expected,{requests});
    assert.equal(same.ok,true);
    assert.deepEqual(same.initialMismatches,[]);
    assert.equal(same.backfilled.length,0);
    assert.ok(!requests.some(url => /dates=20260[89]/.test(url)));
  });

  test(id + ' 暫緩進行中、剛完賽的球隊，積分榜或近期比分取不到就告警', async t => {
    const dir = await folder(t);
    const played = event('101',id);
    const underway = event('102',id,{start:'2026-12-07T06:00Z',type:live,teams:keys(id).slice(2,4)});
    const settled = event('103',id,{start:'2026-12-07T01:00Z',endDate:'2026-12-07T04:30Z',teams:keys(id).slice(4,6)});
    const boards = {[id]:[played,underway,settled]}, expected = {[id]:[played]};
    const run = options => auditLeagueIntegrity({dataDir:dir,league:resultLeagues[id],now,log,dryRun:true,
      request:fetchRequest(stub(boards,expected,options))});
    await repair(dir,id,scoreboard([played],id),fetchRequest(stub(boards,expected)));
    const result = await run();
    assert.equal(result.ok,true);
    assert.equal(result.deferred,4);
    assert.deepEqual(result.mismatches,[]);
    assert.equal((await run({down:id})).ok,null);
    const unavailable = await run({referenceDown:id});
    assert.equal(unavailable.ok,null);
    assert.equal(unavailable.checked,0);
  });
}

test('NBA Cup 冠軍戰、季前賽和季後賽排除，小組賽及延長賽有效', () => {
  const boards = [
    event('201','nba',{headline:'NBA Cup - Group Play'}),
    event('202','nba',{headline:'Emirates NBA Cup Championship'}),
    event('203','nba',{stage:1}),event('204','nba',{stage:3}),
    event('205','nba',{type:{...final,shortDetail:'Final/OT'}})
  ];
  assert.deepEqual(scoreboard(boards,'nba').map(game => game.id),['201','205']);
  assert.ok(scoreboard(boards,'nba').every(game => game.status === 'final'));
});

test('NBA 摘要與比分板不符時保留既有場次與比分', async t => {
  const dir = await folder(t);
  const old = event('201','nba'), updated = event('201','nba',{score:[13,10]});
  await repair(dir,'nba',scoreboard([old],'nba'),fetchRequest(stub({nba:[old]})));
  const before = await readResultFile(fileFor(dir,'nba'));
  const result = await repair(dir,'nba',scoreboard([updated],'nba'),
    fetchRequest(stub({nba:[updated]},undefined,{wrongSummary:[old]})));
  assert.match(result.failed[0][1],/摘要與比分板不符/);
  assert.deepEqual(await readResultFile(fileFor(dir,'nba')),before);
});

test('NBA 第二來源尚未更新部分場數，記下限制並比對可用的精確總分', async t => {
  const dir = await folder(t);
  const played = event('101','nba');
  const boards = {nba:[played]};
  await repair(dir,'nba',scoreboard([played],'nba'),fetchRequest(stub(boards)));
  const result = await auditLeagueIntegrity({dataDir:dir,league:resultLeagues.nba,now,log,dryRun:true,
    request:fetchRequest(stub(boards,boards,{br:[]}))});
  assert.equal(result.ok,true);
  assert.deepEqual(result.referenceLag.map(row => row.teamId).sort(),teamCodes(played).sort());
  assert.ok(result.referenceLag.every(row => row.espn === 1 && row.cbs === 1 && row.basketballReference === 0));
});

test('NFL 延長賽勝負照常，和局另算，季後賽排除，非賽季沿用例行賽場數', async t => {
  const dir = await folder(t);
  const games = [event('201','nfl',{score:[20,20]}),event('202','nfl',{score:[17,20]}),
    event('203','nfl',{score:[34,20],stage:3})];
  games[1].status.period = 5;
  const expected = {nfl:games.slice(0,2)};
  await repair(dir,'nfl',scoreboard(games,'nfl'),fetchRequest(stub({nfl:games},expected)));
  const archive = await readResultFile(fileFor(dir,'nfl'));
  assert.deepEqual(Object.keys(archive),['nfl/201','nfl/202']);
  assert.deepEqual(archive['nfl/201'].score,[20,20]);
  const current = new Date('2027-08-12T06:23Z');
  const requests = [];
  const result = await auditLeagueIntegrity({dataDir:dir,league:resultLeagues.nfl,now:current,log,dryRun:true,
    request:fetchRequest(stub({nfl:[]},expected,{requests,espnSeasons:(id,url) => url.searchParams.has('season') ?
      espnTable(id,totals(id,expected.nfl)) : espnTable(id,totals(id,[]),2027)}))});
  assert.equal(result.ok,true);
  assert.equal(result.season,2026);
  assert.ok(requests.some(url => url.endsWith('standings?season=2026&seasontype=2')));
  assert.ok(requests.some(url => url.includes('dates=202708')));
});

test('NHL 延長賽負及點球負歸入 OTL，SOL 為其中一部分，點球勝方加一球，熱身賽排除', async t => {
  const dir = await folder(t);
  const games = [
    event('201','nhl',{score:[3,2],type:{...final,shortDetail:'Final/OT'}}),
    event('202','nhl',{score:[4,3],start:'2026-12-02T02:00Z',type:{...final,shortDetail:'Final/SO'}}),
    event('203','nhl',{score:[0,6],stage:1,start:'2026-12-03T02:00Z'}),
    event('204','nhl',{score:[0,6],stage:3,start:'2026-12-04T02:00Z'})
  ];
  const boards = {nhl:games}, expected = {nhl:games.slice(0,2)};
  const request = fetchRequest(stub(boards,expected));
  await repair(dir,'nhl',scoreboard(games,'nhl'),request);
  const archive = await readResultFile(fileFor(dir,'nhl'));
  assert.deepEqual(archive.games.map(game => [game.stage,game.finish]),[[2,'overtime'],[2,'shootout'],[3,'regulation']]);
  const [winning,losing] = readEspnResultStandings(espnTable('nhl',totals('nhl',expected.nhl)),resultLeagues.nhl,now).rows;
  assert.deepEqual([winning.wins,winning.pointsFor,losing.losses,losing.overtimeLosses,losing.shootoutLosses],[2,7,0,2,1]);
  assert.equal((await auditLeagueIntegrity({dataDir:dir,league:resultLeagues.nhl,now,request,log,dryRun:true})).ok,true);
});

test('每小時 build 接上三個歷史檔、保留四個 integrity，舊比分不進入今日清單', async t => {
  const dir = await folder(t);
  const integrity = Object.fromEntries(['football',...ids].map(id => [id,{ok:false,checkedAt:stamp}]));
  await writeFile(join(dir,'status.json'),JSON.stringify({lastSuccessAt:null,integrity}));
  const boards = Object.fromEntries(ids.map(id => [id,[event('201',id)]]));
  const update = await build({dataDir:dir,now,fetcher:stub(boards),interval:0});
  assert.deepEqual((await readResultFile(join(dir,'status.json'))).integrity,integrity);
  assert.ok(update.today.leagues.every(league => !league.games.some(game => game.id === '201')));
  for (const id of ids) assert.deepEqual(storedScore(await readResultFile(fileFor(dir,id)),id,'201'),[12,10]);
  await verify(dir);
});

test('對帳各自認台北日期、自癒及手動強制，僅狀態變動也會提交', async t => {
  const dir = await folder(t), baselineDir = await folder(t);
  const status = {integrity:{football:{ok:true},nba:{ok:true,checkedAt:'2026-12-06T16:00Z'},
    nhl:{ok:true,checkedAt:'2026-12-06T15:59Z'}}};
  for (const path of [dir,baselineDir]) await writeFile(join(path,'status.json'),JSON.stringify(status));
  const common = {dataDir:dir,interval:0,scheduled:true,log,fetcher:stub({})};
  const run = options => checkLeagueIntegrities({...common,...options});
  assert.deepEqual(await run({now:new Date('2026-12-07T05:59:59Z')}),{nba:null,nfl:null,nhl:null});
  const due = await run({now:new Date('2026-12-07T06:00Z')});
  assert.equal(due.nba,null);
  assert.equal(due.nfl.ok,true);
  assert.equal(due.nhl.ok,true);
  assert.deepEqual(await run({now}),{nba:null,nfl:null,nhl:null});
  const forced = await run({now,force:true});
  assert.ok(ids.every(id => forced[id].ok === true));
  assert.deepEqual((await readResultFile(join(dir,'status.json'))).integrity,{football:status.integrity.football,...forced});
  assert.equal(await commitPlan({dataDir:dir,baselineDir,now}),'heartbeat');
});

test('無法補回時列出運動、球隊、欄位與雙方數字，來源失敗回警告並保存', async t => {
  const dataDir = await folder(t);
  await writeFile(join(dataDir,'status.json'),'{"complete":true}');
  const lines = [];
  const results = await checkLeagueIntegrities({dataDir,now,interval:0,log:line => lines.push(line),
    fetcher:stub({}, {nfl:[event('201','nfl')]},{referenceDown:'nhl'})});
  assert.equal(results.nfl.ok,false);
  assert.equal(results.nhl.ok,null);
  assert.ok(lines.some(line => /^::error::NFL .* 已賽，我方 0、ESPN 積分榜／365scores 1$/.test(line)));
  assert.ok(lines.some(line => /^::warning::NHL .*積分榜.*503/.test(line)));
  assert.deepEqual((await readResultFile(join(dataDir,'status.json'))).integrity,results);
});

test('月比分達上限才拆日，超過每日請求預算仍保留已確認場次', async () => {
  const game = event('101','nfl');
  const calls = [];
  const request = fetchRequest(async url => {
    const date = new URL(url).searchParams.get('dates');
    calls.push(date);
    return Response.json({events:date.length === 6 ? Array(500).fill(game) : date === '20261130' ? [game] : []});
  });
  const from = Date.parse('2026-11-30T12:00Z');
  const {complete,games} = await leagueScoreboard(resultLeagues.nfl,from,Date.parse('2026-12-31T16:00Z'),request,log);
  assert.equal(complete,false);
  assert.equal(calls.filter(day => day.length === 6).length,2);
  assert.equal(calls.filter(day => day.length === 8).length,14);
  assert.deepEqual(games.map(game => game.id),['101']);
});
