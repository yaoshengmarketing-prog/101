import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { build, commitPlan, phase1Requester, updateHockey, verify } from './build-phase1.mjs';
import capture from './fixtures/hockey-lottery-capture.sample.json' with {type:'json'};
import raw from './fixtures/hockey-lottery-raw.sample.json' with {type:'json'};
import goalieFixture from './fixtures/hockey-goalies.sample.json' with {type:'json'};

const now = new Date('2026-12-06T13:30:00Z');
const final = {id:'401892865',date:'2026-12-06T00:00:00Z',season:{type:2},competitions:[{
  status:{type:{name:'STATUS_FINAL',shortDetail:'Final/OT'}}, competitors:[
    {homeAway:'away',team:{id:'17',abbreviation:'COL'},score:'4',linescores:[1,1,1,1].map((value,i) => ({period:i+1,value}))},
    {homeAway:'home',team:{id:'13',abbreviation:'NYR'},score:'3',linescores:[0,3,0,0].map((value,i) => ({period:i+1,value}))}
  ]
}]};
const nsh = {id:'401892871',date:'2026-12-06T20:00:00Z',season:{type:2},competitions:[{
  status:{type:{name:'STATUS_SCHEDULED'}},competitors:[
    {homeAway:'away',team:{id:'18',abbreviation:'SJ'}},
    {homeAway:'home',team:{id:'29',abbreviation:'PIT'}}
  ]
}]};
const nhlGame = {id:2026020470,startTimeUTC:final.date,gameState:'OFF',gameType:2,
  awayTeam:{abbrev:'COL',score:4},homeTeam:{abbrev:'NYR',score:3},gameOutcome:{lastPeriodType:'OT'}};
const score365 = {competitionId:366,id:4774813,startTime:final.date,shortStatusText:'Final/OT',statusGroup:4,
  awayCompetitor:{symbolicName:'COL',score:4},homeCompetitor:{symbolicName:'NYR',score:3}};
const rail = {linescore:{byPeriod:[
  ...[[1,0],[1,3],[1,0]].map(([away,home],i) => ({away,home,periodDescriptor:{number:i+1,periodType:'REG'}})),
  {away:1,home:0,periodDescriptor:{number:4,periodType:'OT'}}
]}};
const historyLanding = {...nhlGame,summary:{scoring:[
  [[0,1,0]],[[1,1,1],[1,1,2],[0,2,2],[1,2,3]],[[0,3,3]],[[0,4,3]],
].map((goals,i) => ({
  periodDescriptor:{number:i+1,periodType:i < 3 ? 'REG' : 'OT'},
  goals:goals.map(([side,awayScore,homeScore],j) => ({timeInPeriod:`0${j+1}:00`,awayScore,homeScore,
    teamAbbrev:{default:side ? 'NYR' : 'COL'}})),
}))}};

test('每小時正式入口保存冰球、辨認盤口檔、不經過運彩 403，已核完賽不再請求單場', async t => {
  const temp = await mkdtemp(join(tmpdir(),'phase1-hockey-'));
  t.after(() => rm(temp,{recursive:true,force:true}));
  const dataDir = join(temp,'data'), baselineDir = join(temp,'baseline');
  const calls = [];
  let unavailable = false;
  const fetcher = async rawUrl => {
    const url = new URL(rawUrl);
    calls.push(url);
    const {hostname,pathname,searchParams} = url;
    if (/(^|\.)sportslottery\.com\.tw$/.test(hostname)) return new Response(null,{status:403});
    if (pathname.includes('/hockey/nhl/scoreboard')) {
      if (unavailable) return new Response(null,{status:503});
      const date = searchParams.get('dates');
      return Response.json({events:date === '20261205' ? [final] : date === '20261206' ? [nsh] : []});
    }
    if (hostname === 'webws.365scores.com' && searchParams.get('competitions') === '366') {
      return unavailable ? new Response(null,{status:503}) : Response.json({games:[score365]});
    }
    if (hostname === 'api-web.nhle.com' && pathname.endsWith('/schedule/2026-12-05')) {
      return Response.json({regularSeasonStartDate:'2026-12-05',gameWeek:[{date:'2026-12-05',games:[nhlGame]}]});
    }
    if (pathname.includes('/hockey/nhl/summary')) return Response.json({header:{id:final.id},boxscore:{}});
    if (pathname.endsWith('/right-rail')) return Response.json(rail);
    if (pathname.endsWith('/boxscore')) return Response.json({id:nhlGame.id,playerByGameStats:{}});
    if (pathname.endsWith('/landing')) return Response.json(historyLanding);
    return new Response(null,{status:503});
  };
  const run = time => build({dataDir,now:time,fetcher,interval:0});
  const file = join(dataDir,'hockey.json');
  const read = async () => JSON.parse(await readFile(file,'utf8'));
  const detailCalls = () => calls.filter(({pathname}) => /nhl\/summary|\/gamecenter\//.test(pathname)).length;

  await run(now);
  const first = await read();
  assert.equal(first.date,'2026-12-06');
  assert.equal(first.tomorrow,'2026-12-07');
  assert.equal(first.games.length,2);
  assert.deepEqual(first.games[0].hockey.score.regulation,[3,3]);
  assert.deepEqual(first.games[0].score,[4,3]);
  assert.equal(first.games[1].hockey.taiwan,null);
  assert.deepEqual(first.games[0].hockey.marketForm,{locked:true});
  assert.equal(first.games[1].hockey.marketForm.locked,false);
  assert.equal(detailCalls(),4);
  const history = JSON.parse(await readFile(join(dataDir,'hockey-history.json'),'utf8'));
  assert.deepEqual(history.games[0].goals60,[[1,0,60],[2,1,60],[2,1,120],[2,0,180],[2,1,240],[3,0,60]]);
  await verify(dataDir);

  await mkdir(baselineDir,{recursive:true});
  await copyFile(file,join(baselineDir,'hockey.json'));
  const hockeyOnly = join(temp,'hockey-only');
  await mkdir(hockeyOnly);
  await copyFile(file,join(hockeyOnly,'hockey.json'));
  assert.equal(await commitPlan({dataDir:hockeyOnly,baselineDir,now}),'none');

  const fixture = new URL('./fixtures/hockey-lottery-raw.sample.json',import.meta.url);
  await mkdir(join(dataDir,'lottery-raw'));
  await copyFile(fixture,join(dataDir,'lottery-raw',raw.date + '.json'));
  await run(new Date(+now+60*60_000));
  const second = await read();
  assert.equal(second.games[1].hockey.taiwan.code,'4414');
  assert.equal(second.games[1].hockey.taiwan.markets.total.line,6.5);
  assert.equal(detailCalls(),4);
  await copyFile(file,join(hockeyOnly,'hockey.json'));
  assert.equal(await commitPlan({dataDir:hockeyOnly,baselineDir,now}),'full');

  unavailable = true;
  await run(new Date(+now+2*60*60_000));
  assert.deepEqual(await read(),second);
  unavailable = false;
  await run(new Date(+now+7*60*60_000));
  assert.deepEqual((await read()).games[0].hockey.marketForm,{...second.games[1].hockey.marketForm,locked:true});
  assert.ok(calls.every(({hostname}) => !/(^|\.)sportslottery\.com\.tw$/.test(hostname)));
});

test('正式建置直接讀取放入資料目錄的 schema 2 capture', async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-hockey-capture-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  await writeFile(join(dataDir,'capture.json'),JSON.stringify(capture));
  await build({dataDir,now:new Date(capture.capturedAt),interval:0,fetcher:async url => {
    if (url.includes('/hockey/nhl/scoreboard')) return Response.json({events:url.endsWith('20261206') ? [nsh] : []});
    return new Response(null,{status:503});
  }});
  const output = JSON.parse(await readFile(join(dataDir,'hockey.json'),'utf8'));
  assert.equal(output.games[0].hockey.taiwan.markets.spread.line,-2);
});

test('冰球建置只在賽前三小時核對門將名單，統計有落差時只顯示人選', async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-hockey-goalies-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  const {game,official,lineupArticle,summary,landing} = goalieFixture;
  const paths = [];
  let conflict = false;
  const fetcher = async raw => {
    const url = new URL(raw);
    paths.push(url.pathname);
    if (url.pathname.endsWith('/scoreboard')) {
      return Response.json({events:url.searchParams.get('dates') === '20261206' ? [game] : []});
    }
    if (url.pathname.endsWith('/schedule/2026-12-06')) {
      return Response.json({regularSeasonStartDate:'2026-12-06',gameWeek:[{date:'2026-12-06',games:[official]}]});
    }
    if (url.pathname.includes('nhl-lineup-projections')) {
      return new Response(`<script type="application/ld&#x2B;json">${JSON.stringify(lineupArticle)}</script>`);
    }
    if (url.pathname.endsWith('/summary')) {
      const stats = structuredClone(summary);
      if (conflict) stats.goalies.homeTeam.athletes[0].statistics.find(row => row.name === 'savePct').displayValue = '.901';
      return Response.json(stats);
    }
    if (url.pathname.endsWith('/landing')) return Response.json(landing);
    return new Response(null,{status:503});
  };
  const run = async stamp => (await updateHockey({
    date:'2026-12-07',stamp,dataDir,request:phase1Requester(fetcher,stamp,[],0)
  })).snapshot.games[0].hockey;

  const early = await run('2026-12-06T16:59:00Z');
  assert.deepEqual(early.goalie,[]);
  assert.ok(!paths.some(path => /lineup-projections|\/landing|\/summary/.test(path)));
  const nearby = await run('2026-12-06T17:14:00Z');
  assert.equal(nearby.formScope,'regularSeason');
  assert.deepEqual(nearby.goalie,[
    {name:'雅羅斯拉夫·阿斯卡洛夫',confirmed:false,season:{count:21,savePct:0.89,gaa:3.23}},
    {name:'謝爾蓋·穆拉紹夫',confirmed:false,season:{count:11,savePct:0.887,gaa:3.38}}
  ]);
  conflict = true;
  const incomplete = await run('2026-12-06T17:29:00Z');
  assert.deepEqual(incomplete.goalie[1],{name:'謝爾蓋·穆拉紹夫',confirmed:false});
});

test('下一場休息日納入雙方賽程一致的前一場，延期後移除', async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-hockey-rest-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  const {game,official} = goalieFixture;
  const stamp = '2026-12-06T16:59:00Z';
  const nextStart = '2026-12-07T20:00:00Z';
  const next = {...game,id:'401892875',date:nextStart,competitions:[{...game.competitions[0],date:nextStart}]};
  const nextOfficial = {...official,id:2026020481,startTimeUTC:nextStart};
  let postponed = false;
  const fetcher = async raw => {
    const url = new URL(raw);
    if (url.pathname.endsWith('/scoreboard')) {
      const date = url.searchParams.get('dates');
      return Response.json({events:date === '20261206' ? [game] : date === '20261207' ? [next] : []});
    }
    if (url.pathname.endsWith('/schedule/2026-12-06')) {
      const previous = {...official,gameScheduleState:postponed ? 'PPD' : 'OK'};
      return Response.json({regularSeasonStartDate:'2026-12-06',gameWeek:[
        {date:'2026-12-06',games:[previous]}, {date:'2026-12-07',games:[nextOfficial]}
      ]});
    }
    return new Response(null,{status:503});
  };
  const run = async () => (await updateHockey({
    date:'2026-12-07',stamp,dataDir,request:phase1Requester(fetcher,stamp,[],0)
  })).snapshot.games[1].hockey.rest;
  const rest = {days:0,backToBack:true,hours:24};
  assert.deepEqual(await run(),[rest,rest]);
  postponed = true;
  assert.deepEqual(await run(),[null,null]);
});
