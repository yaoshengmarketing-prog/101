import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { build, commitPlan, verify } from './build-phase1.mjs';
import capture from './fixtures/hockey-lottery-capture.sample.json' with {type:'json'};
import raw from './fixtures/hockey-lottery-raw.sample.json' with {type:'json'};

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
      return Response.json({gameWeek:[{games:[nhlGame]}]});
    }
    if (pathname.includes('/hockey/nhl/summary')) return Response.json({header:{id:final.id},boxscore:{}});
    if (pathname.endsWith('/right-rail')) return Response.json(rail);
    if (pathname.endsWith('/boxscore')) return Response.json({id:nhlGame.id,playerByGameStats:{}});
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
  assert.equal(detailCalls(),3);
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
  assert.equal(detailCalls(),3);
  await copyFile(file,join(hockeyOnly,'hockey.json'));
  assert.equal(await commitPlan({dataDir:hockeyOnly,baselineDir,now}),'full');

  unavailable = true;
  await run(new Date(+now+2*60*60_000));
  assert.deepEqual(await read(),second);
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
