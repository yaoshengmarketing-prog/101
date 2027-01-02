import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build, commitPlan, phase1Requester, verify} from './build-phase1.mjs';
import {auditFootballCompetition, checkFootballIntegrity, integrityDue} from './check-football-integrity.mjs';
import {footballCompetitions, footballScoreboard, recentFootballStart,
  repairFootballResults} from './football-scoreboard-history.mjs';
import history from './fixtures/espn-football-integrity-20261206.json' with {type:'json'};

const now = new Date('2026-12-07T06:23:00Z');
const league = {...footballCompetitions.find(row => row.id === 'eng.1'),teams:2};
const final = {name:'STATUS_FULL_TIME',state:'post',completed:true};
const kickoff = '2026-12-05T20:00Z';
const saved = {teams:['1','2'],score:[2,1],start:kickoff,half:[1,1],firstGoal:'1',endedAt:'2026-12-05T21:56Z'};
const alert = {checkedAt:now.toISOString(),ok:false,competitions:{'eng.1':{mismatches:[{team:'球隊對帳字樣'}]}}};
const failed = () => new Response(null,{status:503});
const logs = () => {};

function fixtureEvent(id, {start = kickoff,type = final,home = '1',away = '2',score = [2,1],stage = 'regular-season',endDate} = {}) {
  const competitors = [home,away].map((id,i) => ({
    homeAway:['home','away'][i],team:{id,displayName:'球隊 ' + id},score:String(score[i])
  }));
  return {id,date:start,season:{year:2026,slug:stage},
    competitions:[{status:{type},competitors,endDate}]};
}

function fixtureTable(rows) {
  return {season:{year:2026},children:[{standings:{entries:rows.map(([id,played,wins,ties,losses,pointsFor,pointsAgainst]) => ({
    team:{id,displayName:'球隊 ' + id},
    stats:Object.entries({gamesPlayed:played,wins,ties,losses,pointsFor,pointsAgainst,points:wins * 3 + ties})
      .map(([name,value]) => ({name,value}))
  }))}}]};
}

const table = fixtureTable([['1',1,1,0,0,2,1],['2',1,0,0,1,1,2]]);
async function audit(archive, eventPages, {standings = table, config = league} = {}) {
  const urls = [];
  const fetcher = async url => {
    urls.push(url);
    if (url.endsWith('/standings')) return standings ? Response.json(standings) : failed();
    const date = new URL(url).searchParams.get('dates');
    return Response.json({events:eventPages[date] ?? []});
  };
  const request = phase1Requester(fetcher,now.toISOString(),[],0);
  return {result:await auditFootballCompetition({archive,league:config,now,year:2026,request,log:logs}),urls};
}

test('真實歷史：兩天後的 build 從 ESPN 月賽程補回 #196 到 #199 之間漏掉的四筆', async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'football-hourly-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  await writeFile(join(dataDir,'status.json'),JSON.stringify({lastSuccessAt:null,integrity:{football:alert,nfl:{ok:true}}}));
  let available = false;
  const fetcher = async url => {
    const [,competition] = /soccer\/([^/]+)\/scoreboard\?dates=202612&limit=200$/.exec(url) ?? [];
    return competition ? Response.json(available ? history.scoreboards[competition] ?? {events:[]} : {events:[]}) : failed();
  };
  const options = {dataDir,fetcher,interval:0};
  await build({...options,now});
  const file = join(dataDir,'football-history','2026.json');
  await assert.rejects(readFile(file),{code:'ENOENT'});
  available = true;
  const second = await build({...options,now:new Date('2026-12-09T06:23Z')});
  assert.equal(second.today.date,'2026-12-09');
  assert.ok(second.today.leagues.every(row => row.games.length === 0));
  const archive = JSON.parse(await readFile(file,'utf8'));
  assert.deepEqual(archive,history.expected);
  const state = JSON.parse(await readFile(join(dataDir,'status.json'),'utf8'));
  assert.deepEqual(state.integrity,{football:alert,nfl:{ok:true}});
  await verify(dataDir);
});

test('重掃保留完賽細節，隔天補收延遲、延期後完賽與零比零，並留下比分修正', async () => {
  const archive = {'eng.1/91':structuredClone(saved)};
  const postponement = {name:'STATUS_POSTPONED',state:'post',completed:false};
  const late = {name:'STATUS_IN_PROGRESS',state:'in'};
  const rejected = [
    fixtureEvent('95',{type:{name:'STATUS_ABANDONED',state:'post',completed:true}}),
    fixtureEvent('96',{type:{name:'STATUS_FORFEIT',state:'post',completed:true}}),
    fixtureEvent('97',{type:{name:'STATUS_FINAL_AET',state:'post',completed:true}}),
  ];
  let events = [fixtureEvent('91'),fixtureEvent('92',{type:late}),fixtureEvent('93',{type:postponement}),...rejected];
  let down = false;
  const lines = [];
  async function sweep(time) {
    const request = phase1Requester(async () => down ? failed() : Response.json({events}),time.toISOString(),[],0);
    const recent = await footballScoreboard(league,recentFootballStart(time),time,request,line => lines.push(line));
    return repairFootballResults(archive,league,recent.games,line => lines.push(line));
  }
  assert.deepEqual(await sweep(now),{backfilled:[],corrected:[]});
  assert.deepEqual(archive,{'eng.1/91':saved});
  events = [fixtureEvent('91',{score:[3,1]}),fixtureEvent('92'),
    fixtureEvent('93',{start:'2026-12-07T10:00Z',score:[0,0]}),...rejected];
  assert.deepEqual(await sweep(new Date('2026-12-08T06:23Z')),{
    backfilled:['eng.1/92','eng.1/93'],corrected:[{key:'eng.1/91',before:[2,1],after:[3,1]}]
  });
  assert.deepEqual(archive['eng.1/91'],{...saved,score:[3,1]});
  assert.equal(archive['eng.1/93'].start,'2026-12-07T10:00Z');
  assert.deepEqual(archive['eng.1/93'].score,[0,0]);
  const before = structuredClone(archive);
  down = true;
  await sweep(new Date('2026-12-08T07:23Z'));
  assert.deepEqual(archive,before);
  assert.ok(lines.some(line => line.includes('更正 eng.1/91')));
  assert.ok(lines.some(line => line.startsWith('::warning::')));
});

test('月賽程達 ESPN 上限時只補查範圍內的美東日期，日頁仍達上限就丟棄該頁', async () => {
  const dates = [];
  const full = Array(200).fill(fixtureEvent('91'));
  const request = phase1Requester(async url => {
    const date = new URL(url).searchParams.get('dates');
    dates.push(date);
    return Response.json({events:date === '20261205' ? [fixtureEvent('91')] : full});
  },now.toISOString(),[],0);
  const result = await footballScoreboard(league,Date.parse('2026-12-05T16:00Z'),Date.parse('2026-12-06T04:59Z'),request,logs);
  assert.equal(result.complete,true);
  assert.deepEqual(dates,['202612','20261205']);
  assert.deepEqual(result.games.map(game => game.id),['91']);
  const next = await footballScoreboard(league,Date.parse('2026-12-06T05:00Z'),now,request,logs);
  assert.equal(next.complete,false);
  assert.deepEqual(next.games,[]);
});

test('歐戰只收聯賽階段，澳洲季後賽即使九十分鐘結束也不入例行榜', async () => {
  const request = phase1Requester(async url => Response.json({events:url.includes('aus.1') ?
    [fixtureEvent('99',{stage:'playoffs'}),fixtureEvent('91')] :
    [fixtureEvent('98',{stage:'qualifying'}),fixtureEvent('99',{stage:'knockout-round-playoffs'}),
      fixtureEvent('91',{stage:'league-phase'})]}),now.toISOString(),[],0);
  for (const id of ['uefa.europa','aus.1']) {
    const competition = footballCompetitions.find(row => row.id === id);
    const {games} = await footballScoreboard(competition,recentFootballStart(now),now,request,logs);
    assert.deepEqual(games.map(game => game.id),['91']);
  }
});

test('對帳一致時比對六欄，僅查積分榜及近期比分', async () => {
  const {result,urls} = await audit({'eng.1/91':saved},{'202612':[fixtureEvent('91')]});
  assert.deepEqual([result.ok,result.teams,result.checked,result.mismatches,result.backfilled],[true,2,2,[],[]]);
  assert.equal(urls.length,3); // 12/01 台北凌晨在美東仍是 11 月。
});

test('對帳發現舊缺漏，重掃球季補回同一場後轉為一致', async () => {
  const archive = {};
  const event = fixtureEvent('91',{start:'2026-10-05T20:00Z'});
  const {result,urls} = await audit(archive,{'202610':[event]});
  assert.equal(result.ok,true);
  assert.deepEqual(result.missing,[]);
  assert.deepEqual(result.mismatches,[]);
  assert.ok(result.initialMismatches.some(({field}) => field === 'played'));
  assert.deepEqual(result.backfilled,['eng.1/91']);
  assert.deepEqual(archive['eng.1/91'].score,[2,1]);
  assert.equal(urls.filter(url => url.includes('dates=202611')).length,1);
});

test('對帳找不到遺漏場次仍失敗，積分榜取不到或球季不符則是無法對帳', async () => {
  const {result} = await audit({},{});
  assert.equal(result.ok,false);
  assert.deepEqual(result.missing.map(({teamId,games}) => [teamId,games]),[['1',1],['2',1]]);
  assert.ok(result.mismatches.some(({team,field,ours,theirs}) => team === '球隊 1' && field === 'pointsFor' && ours === 0 && theirs === 2));
  for (const standings of [null,{...table,season:{year:2025}},fixtureTable([['1',1,1,0,0,2,1]])]) {
    const unavailable = await audit({},{},{standings});
    assert.equal(unavailable.result.ok,null);
    assert.equal(unavailable.result.checked,0);
    assert.equal(unavailable.urls.length,1);
  }
});

test('進行中及剛完賽的球隊暫不比，其餘球隊依舊對帳', async () => {
  const config = {...league,teams:6};
  const delayedTable = fixtureTable([
    ['1',0,0,0,0,0,0],['2',0,0,0,0,0,0],['3',0,0,0,0,0,0],['4',0,0,0,0,0,0],
    ['5',1,1,0,0,2,1],['6',1,0,0,1,1,2],
  ]);
  const events = [
    fixtureEvent('91',{start:'2026-12-07T00:00Z',endDate:'2026-12-07T04:00Z'}),
    fixtureEvent('92',{start:'2026-12-07T06:00Z',type:{name:'STATUS_IN_PROGRESS',state:'in'},home:'3',away:'4'}),
  ];
  const archive = {'eng.1/93':{...saved,teams:['5','6']}};
  const {result} = await audit(archive,{'202612':events},{standings:delayedTable,config});
  assert.deepEqual([result.ok,result.checked,result.deferred,result.mismatches],[true,2,4,[]]);
  assert.deepEqual(result.backfilled,['eng.1/91']);
  assert.ok(archive['eng.1/91']);
});

test('球隊差異寫入狀態檔及 Actions error，其他賽事無法取得時仍保留真正失敗', async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'football-audit-error-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  const status = join(dataDir,'status.json');
  await writeFile(status,'{"complete":true,"integrity":{"nfl":{"ok":true}}}');
  const rows = [['1',1,1,0,0,2,1],['2',1,0,0,1,1,2],
    ...Array.from({length:18},(_,i) => [String(i+3),0,0,0,0,0,0])];
  const messages = [];
  const result = await checkFootballIntegrity({dataDir,now,interval:0,log:line => messages.push(line),fetcher:async url => {
    if (/eng\.1\/standings$/.test(url)) return Response.json(fixtureTable(rows));
    return url.includes('/scoreboard?') ? Response.json({events:[]}) : failed();
  }});
  assert.equal(result.ok,false);
  assert.equal(result.competitions['eng.1'].missing.length,2);
  assert.equal(result.competitions['fra.1'].ok,null);
  assert.ok(messages.some(line => /::error::英超（eng.1） 球隊 1 已賽，.*我方 0、對方 1/.test(line)));
  assert.deepEqual(JSON.parse(await readFile(status,'utf8')),
    {complete:true,integrity:{nfl:{ok:true},football:result}});
});

test('台北 14:00 門檻、漏跑後補執行、手動強制及只改對帳結果的提交計畫', async t => {
  assert.equal(integrityDue(undefined,new Date('2026-12-07T05:59:59Z')),false);
  assert.equal(integrityDue('2026-12-06T15:59:59Z',new Date('2026-12-07T06:00Z')),true);
  assert.equal(integrityDue('2026-12-06T16:00Z',now),false);
  assert.equal(integrityDue(undefined,new Date('2026-12-07T07:23Z')),true);
  const dataDir = await mkdtemp(join(tmpdir(),'football-audit-'));
  const baselineDir = await mkdtemp(join(tmpdir(),'football-baseline-'));
  t.after(() => Promise.all([dataDir,baselineDir].map(dir => rm(dir,{recursive:true,force:true}))));
  const file = join(dataDir,'status.json');
  const previous = {complete:true,integrity:{football:alert,nfl:{ok:true}}};
  await Promise.all([dataDir,baselineDir].map(dir => writeFile(join(dir,'status.json'),JSON.stringify(previous))));
  const messages = [];
  const options = {dataDir,now,scheduled:true,interval:0,log:line => messages.push(line),fetcher:failed};
  assert.equal(await checkFootballIntegrity(options),null);
  assert.deepEqual(messages,['今天已對帳']);
  assert.equal(await commitPlan({baselineDir,dataDir,now}),'none');
  const result = await checkFootballIntegrity({...options,force:true});
  assert.equal(result.ok,null);
  assert.ok(messages.some(line => line.startsWith('::warning::') && line.includes('無法對帳')));
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),{...previous,integrity:{football:result,nfl:{ok:true}}});
  assert.equal(await commitPlan({baselineDir,dataDir,now}),'heartbeat');
  await writeFile(join(baselineDir,'status.json'),await readFile(file));
  assert.equal(await checkFootballIntegrity(options),null);
  assert.equal(await commitPlan({baselineDir,dataDir,now}),'none');
});

test('工作流程維持每小時排程，先抓取及對帳、再提交及發布，最後依結果亮紅或警告', async () => {
  const workflow = await readFile(new URL('../../../.github/workflows/preview-phase1-data.yml',import.meta.url),'utf8');
  assert.match(workflow,/cron: '23 \* \* \* \*'/);
  assert.match(workflow,/14:00 台北（06:00 UTC）/);
  assert.match(workflow,/workflow_dispatch:\s+inputs:\s+integrity:[\s\S]*?type: boolean/);
  assert.match(workflow,/id: integrity\s+continue-on-error: true/);
  assert.match(workflow,/id: league_integrity\s+continue-on-error: true\s+timeout-minutes: 2\s+env:\s+INTEGRITY_FORCE: \$\{\{ inputs.integrity \}\}/);
  assert.match(workflow,/check-football-integrity\.mjs --scheduled/);
  assert.match(workflow,/check-league-integrity\.mjs --scheduled/);
  assert.match(workflow,/timeout-minutes: 85/);
  assert.match(workflow,/force_v2_batch:[\s\S]*?type: boolean/);
  const steps = ['抓取公開資料','足球逐場比分對帳及補漏','NBA、NFL、NHL 逐場比分對帳及補漏','足球角球更新','足球角球每日對帳','寫入賽前角球資料',
    '冬季運動 v2 新鮮度檢查','籃球 v2 每日批次','足球 v2 每日批次','冰球 v2 每日批次','網球 v2 每日批次','冬季運動 v2 批次摘要',
    '判斷是否提交','驗證輸出','保存資料或更新狀態並重新發布','對帳結果'];
  const positions = steps.map(step => workflow.indexOf('- name: ' + step));
  assert.ok(positions[0] >= 0 && positions.every((at,i) => !i || at > positions[i-1]));
  assert.match(workflow,/id: v2_basketball\s+if: steps\.v2_gate\.outputs\.decision == 'run'\s+continue-on-error: true/);
  assert.match(workflow,/id: v2_football\s+if: steps\.v2_gate\.outputs\.football == 'run'\s+continue-on-error: true/);
  assert.match(workflow,/id: v2_hockey\s+if: steps\.v2_gate\.outputs\.decision == 'run' \|\| steps\.v2_gate\.outputs\.hockey == 'run'\s+continue-on-error: true/);
  assert.match(workflow,/id: v2_tennis\s+if: steps\.v2_gate\.outputs\.decision == 'run'\s+continue-on-error: true/);
  const script = workflow.slice(positions.at(-1)).split('\n      - name: ')[0].split('run: |\n')[1];
  const run = (res,leagues) => execFileSync('bash',['-e','-c',script],
    {env:{INTEGRITY_RESULT:res,CORNERS_RESULT:'skipped',NBA_RESULT:'skipped',NFL_RESULT:'true',NHL_RESULT:'true',...leagues},
      encoding:'utf8',stdio:['ignore','pipe','pipe']});
  assert.throws(() => run('false'),{status:1,stdout:/::error::足球/});
  assert.match(run('null'),/::warning::/);
  assert.equal(run('skipped'),'');
  assert.match(run('true',{CORNERS_RESULT:'null'}),/::warning::足球角球/);
  assert.throws(() => run('true',{CORNERS_RESULT:'false'}),{status:1,stdout:/::error::足球角球/});
  assert.throws(() => run('true',{NBA_RESULT:'false',NFL_RESULT:'null',NHL_RESULT:'false'}),
    {status:1,stdout:/::error::NBA[^\n]*\n::warning::NFL[^\n]*\n::error::NHL/});
});
