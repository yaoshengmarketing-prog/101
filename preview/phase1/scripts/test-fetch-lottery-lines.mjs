import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadOddsSnapshots, oddsForTarget, LOTTERY, SCOREBOARD } from '../../../football/scripts/official-odds.mjs';
import { build } from './build-phase1.mjs';
import { captureLotteryLines } from './fetch-lottery-lines.mjs';
import { parseOfficialFootball, parseTaiwanList } from './odds.mjs';

const date = '2025-12-03';
const capturedAt = '2025-12-02T13:00:00.000Z';
const teams = (away,home) => [{key:away},{key:home}];
const [nbaAway,nbaHome] = teams('MEM','DET');
const soccerAway = {id:'86',key:'real madrid'};
const soccerHome = {id:'89',key:'real sociedad'};
const game = (espnId,start,away,home) => ({espnId,start,away,home,status:'scheduled'});
const nba = game('401910076','2025-12-03T00:00:00.000Z',nbaAway,nbaHome);
const soccer = game('401882698','2025-12-02T18:00:00.000Z',soccerAway,soccerHome);
const selections = ['H','A','D'].map((hadvalue,i) => ({
  hadvalue,competitornumber:String(i+1),currentpriceup:4,currentpricedown:5
}));
const total = ['12','13'].map((externalreference,i) => ({...selections[i],externalreference,name:i ? '小' : '大'}));
const market = (name,externalreference,options) => ({
  name,externalreference,ismainline:true,is4inrunning:false,istradable:true,idfobolifestate:'O',
  selections:options,listcode:'1189',idfotournament:'99',tournamentname:'西班牙甲級聯賽'
});
const official = (game,away,home,markets) => ({
  tsstart:game.start,participantname_away:away,participantname_home:home,markets
});
const nbaEvent = {
  ...official(nba,'曼斐斯灰熊','底特律活塞',[
    market('不讓分','',selections.slice(0,2)),
    market('[總分]讓分 -3.5','',selections.slice(0,2)),
    market('[總分]大小 220.5','',total),
    market('[上半場]大小 115.5','',total)
  ]),
  idfoevent:'237.456',idfoeventtype:'MATCH',tournamentname:'美國職籃'
};
const soccerEvent = official(soccer,'皇家馬德里','皇家社會',[
  market('不讓分','',selections),
  market('讓分','14/hcp=0:1',selections),
  market('大小','18/total=2.5',total)
]);
const input = {
  nba:{status:200,capturedAt,payload:{data:[nbaEvent]}},
  football:{status:200,capturedAt,payload:{data:[soccerEvent]}}
};

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(),'lottery-capture-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const dataDir = join(root,'data');
  await mkdir(dataDir);
  await writeFile(join(dataDir,'today.json'),JSON.stringify({
    date,tomorrow:'2025-12-04',leagues:[{id:'nba',games:[nba]},{id:'esp.1',games:[soccer]}],lottery:[]
  }));
  const oddsFile = join(root,'official-odds-snapshots.json');
  await writeFile(oddsFile,'{}\n');
  return {date,sports:['nba','football'],dataDir,oddsFile,lock:join(root,'capture.lock'),maxAgeMinutes:2_000_000};
}

test('離線匯入的 NBA 與足球全場主盤進入實際建置與足球頁快照',async t => {
  const options = await setup(t);
  const capture = await captureLotteryLines({...options,input:{...input,schema:1},
    fetcher:() => assert.fail('匯入時應為離線')});
  assert.deepEqual(capture.games,{nba:1,football:1});
  assert.equal(capture.files.length,3);
  const totals = JSON.parse(await readFile(join(options.dataDir,'nba-line-snapshots/2025-totals.json'),'utf8'));
  assert.equal(totals.games[nba.espnId + '/' + nba.start].taiwan,220.5);
  const soccerOdds = oddsForTarget({...soccer,id:soccer.espnId,kickoffUTC:soccer.start},await loadOddsSnapshots(options.oddsFile));
  assert.equal(soccerOdds.status,'snapshot');
  assert.deepEqual(soccerOdds.markets.map(m => [m.play,m.threshold]),[['不讓分',null],['讓分',-1],['大小',2.5]]);

  const fetcher = async url => {
    const address = new URL(url);
    const fixture = {nba,'esp.1':soccer}[address.pathname.split('/').at(-2)];
    if (address.pathname.endsWith('/scoreboard')) {
      return Response.json({events:fixture && address.searchParams.get('dates') === '20251203' ? [{
        id:fixture.espnId,date:fixture.start,competitions:[{
          status:{type:{state:'pre'}},
          competitors:['away','home'].map(homeAway => ({
            homeAway,team:{id:fixture[homeAway].id ?? fixture[homeAway].key,abbreviation:fixture[homeAway].key}
          }))
        }]
      }] : []});
    }
    return new Response(null,{status:503});
  };
  const {today,report} = await build({dataDir:options.dataDir,footballOddsFile:options.oddsFile,
    now:new Date('2025-12-02T17:00:00.000Z'),interval:0,fetcher});
  // 現況建置仍會詢問戰情室；戰情室失敗時改用已匯入的官網快照。
  assert.ok(report.requests.some(row => row.url?.includes('www.esportslottery.com.tw') ||
    row.item.startsWith('odds.taiwan.') || /\.odds\.taiwan\./.test(row.item)));
  assert.ok(report.requests.filter(row => row.url?.includes('www.esportslottery.com.tw') ||
    row.item.startsWith('odds.taiwan.') || /\.odds\.taiwan\./.test(row.item))
    .every(row => row.status === 503 || row.ok === false || row.error));
  const output = id => today.leagues.find(league => league.id === id).games[0].odds.taiwan;
  assert.deepEqual(output('nba'),{
    capturedAt,moneyline:{home:1.8,away:1.8},spread:-3.5,spreadPrice:{home:1.8,away:1.8},
    total:220.5,totalPrice:{over:1.8,under:1.8}
  });
  assert.deepEqual(output('esp.1'),{
    capturedAt,code:'1189',moneyline:{home:1.8,draw:1.8,away:1.8},spread:-1,spreadPrice:{home:1.8,draw:1.8,away:1.8},
    total:2.5,totalPrice:{over:1.8,under:1.8}
  });
});

test('首個 403、429 或 200 驗證頁停止整輪；檔案鎖拒絕併行',async t => {
  for (const status of [403,429,200]) {
    const options = await setup(t);
    let requests = 0;
    const fetcher = async () => { requests++; return new Response('<title>Just a moment...</title>',{status}); };
    await writeFile(options.lock,'已占用');
    await assert.rejects(captureLotteryLines({...options,fetcher}),/檔案鎖/);
    assert.equal(requests,0);
    await rm(options.lock);
    await assert.rejects(captureLotteryLines({...options,fetcher}),/已擋下/);
    assert.equal(requests,1);
    assert.match(await readFile(options.lock + '.blocked','utf8'),/已擋下/);
    assert.equal(await readFile(options.oddsFile,'utf8'),'{}\n');
    await assert.rejects(readFile(join(options.dataDir,'nba-line-snapshots/2025.json')), {code:'ENOENT'});
  }
});

test('同日期作業間隔五秒，保留封鎖紀錄的連線不會重送',async t => {
  const options = await setup(t);
  const previous = Date.now() - 4750;
  await writeFile(options.lock + '.finished',String(previous));
  let startedAt;
  const fetcher = async () => { startedAt = Date.now(); return new Response(null,{status:403}); };
  await assert.rejects(captureLotteryLines({...options,fetcher}),/已擋下/);
  assert.ok(startedAt - previous >= 5000);
  await writeFile(options.lock + '.finished',String(Date.now() - 5000));
  await assert.rejects(captureLotteryLines({...options,fetcher:() => assert.fail('來源已停用')}),/已暫停連線/);
});

test('任一運動的匯入回應被擋，成功解析的另一項也不寫入',async t => {
  const options = await setup(t);
  await assert.rejects(captureLotteryLines({...options,input:{...input,football:{status:429}}}),/已擋下/);
  await assert.rejects(readFile(join(options.dataDir,'nba-line-snapshots/2025.json')), {code:'ENOENT'});
  assert.equal(await readFile(options.oddsFile,'utf8'),'{}\n');
});

test('官方足球清單只收所需的九個聯賽，排除名稱相近的青年聯賽',() => {
  const names = [
    '英格蘭超級聯賽','西班牙甲級聯賽','義大利甲級聯賽','德國甲級聯賽','法國甲級聯賽',
    '歐洲冠軍聯賽','歐洲聯賽','日本甲級聯賽','澳洲A聯賽','英格蘭超級聯賽U21'
  ];
  const data = names.map(tournamentname => ({
    ...soccerEvent,markets:soccerEvent.markets.map(row => ({...row,tournamentname}))
  }));
  assert.deepEqual(parseOfficialFootball({data}).map(r => r.league),[
    'eng.1','esp.1','ita.1','ger.1','fra.1','uefa.champions','uefa.europa','jpn.1','aus.1'
  ]);
});

const boxDate = '2026-12-07';
const boxFixture = name => readFile(new URL(`fixtures/esl-box-${name}.html`,import.meta.url),'utf8');
const basketballPath = '/events?sport=basketball';
const basketballNext = basketballPath + '&pastOffset=0&offset=20';

test('戰情室分頁真實片段經限速抓到 NBA 和足球快照，並進入建置',async t => {
  const options = await setup(t);
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-06T13:00:00Z')});
  const basketball = game('401937096','2026-12-06T20:30:00.000Z',{key:'PHX'},{key:'HOU'});
  basketball.odds = {taiwan:{code:'330',spread:-8.5,open:{spread:-8.5}}};
  const football = game('401879209','2026-12-06T16:30:00.000Z',{id:'359',key:'arsenal'},{id:'367',key:'tottenham hotspur'});
  const nbaPath = '/events/basketball/2026-12-07/jbot-nba-2026-12-07-330';
  const footballPath = '/events/football/2026-12-07/jbot-ftb-2026-12-07-1015';
  const entries = new Map([
    [basketballPath,'nba-list-1'],[basketballNext,'nba-list-2'],['/events?sport=football','football-list'],
    [nbaPath,'nba-event'],[footballPath,'football-event']
  ]);
  await writeFile(join(options.dataDir,'today.json'),JSON.stringify({
    date:boxDate,tomorrow:'2026-12-08',leagues:[{id:'nba',games:[basketball]},{id:'eng.1',games:[football]}],lottery:[]
  }));
  await writeFile(options.lock + '.blocked','既有官方來源 HTTP 403\n');
  const calls = [];
  const capture = await captureLotteryLines({...options,date:boxDate,source:'scoreboard',maxRequests:5,
    fetcher:async (url,options) => {
      const address = new URL(url), path = address.pathname + address.search;
      assert.equal(address.origin,SCOREBOARD);
      assert.equal(options.method,'GET');
      assert.equal(options.credentials,'omit');
      assert.equal(options.redirect,'manual');
      assert.deepEqual(new Headers(options.headers),new Headers({Accept:'text/html'}));
      const previous = calls.at(-1);
      const now = performance.now();
      if (previous) assert.ok(now - previous.endedAt >= 5000);
      assert.ok(entries.has(path),path);
      const html = await boxFixture(entries.get(path));
      calls.push({path,endedAt:performance.now()});
      return new Response(html);
    }
  });
  assert.deepEqual(calls.map(row => row.path),[...entries.keys()]);
  assert.deepEqual(capture.games,{nba:1,football:1});
  assert.deepEqual(capture.unmatched,[]);
  assert.equal(capture.requests,5);
  const firstPage = parseTaiwanList(await boxFixture('nba-list-1'),{allLeagues:true});
  assert.equal(firstPage.games[0].home,'米蘭奧林匹亞');

  const totals = JSON.parse(await readFile(join(options.dataDir,'nba-line-snapshots/2026-totals.json'),'utf8'));
  assert.equal(totals.games[basketball.espnId + '/' + basketball.start].taiwan,221.5);
  const snapshots = await loadOddsSnapshots(options.oddsFile);
  const {source,sourcePage,markets} = oddsForTarget({...football,id:football.espnId,kickoffUTC:football.start},snapshots);
  assert.equal(source,SCOREBOARD);
  assert.equal(sourcePage,SCOREBOARD + footballPath);
  assert.deepEqual(markets.map(row => [row.play,row.threshold]),[['不讓分',null],['讓分',1],['大小',2.5]]);

  const fetcher = async url => {
    const address = new URL(url);
    if (address.hostname !== 'site.api.espn.com' || !address.pathname.endsWith('/scoreboard')) return new Response(null,{status:503});
    const fixture = {nba:basketball,'eng.1':football}[address.pathname.split('/').at(-2)];
    return Response.json({events:fixture && address.searchParams.get('dates') === '20261206' ? [{
      id:fixture.espnId,date:fixture.start,competitions:[{status:{type:{state:'pre'}},competitors:['away','home'].map(homeAway => ({
        homeAway,team:{id:fixture[homeAway].id ?? fixture[homeAway].key,abbreviation:fixture[homeAway].key}
      }))}]
    }] : []});
  };
  const {today} = await build({dataDir:options.dataDir,footballOddsFile:options.oddsFile,
    now:new Date('2026-12-06T16:05:00.000Z'),interval:0,fetcher});
  const odds = id => today.leagues.find(league => league.id === id).games[0].odds.taiwan;
  assert.deepEqual([odds('nba').moneyline.home,odds('nba').spread,odds('nba').total],[1.16,-9.5,221.5]);
  assert.deepEqual(odds('nba').open,{spread:-8.5});
  assert.deepEqual([odds('eng.1').moneyline.home,odds('eng.1').spread,odds('eng.1').total],[3.3,1,2.5]);
});

test('戰情室達到請求上限即停止，未跟隨分頁，也不寫快照',async t => {
  const options = await setup(t);
  let requests = 0;
  const run = maxRequests => captureLotteryLines({...options,date:boxDate,sports:['nba'],source:'scoreboard',maxRequests,
    fetcher:async () => { requests++; return new Response(await boxFixture('nba-list-1')); }});
  await assert.rejects(run(81),/介於 1 至 80/);
  assert.equal(requests,0);
  await assert.rejects(run(1),/已達 1 筆請求上限/);
  assert.equal(requests,1);
  assert.equal(await readFile(options.oddsFile,'utf8'),'{}\n');
  await assert.rejects(readFile(options.lock + '.blocked'),{code:'ENOENT'});
});

test('戰情室 403、429 或驗證頁即留下球種標記並停止',async t => {
  for (const status of [403,429,200]) {
    const options = await setup(t);
    let requests = 0;
    const run = () => captureLotteryLines({...options,date:boxDate,sports:['nhl'],source:'scoreboard',fetcher:async () => {
      requests++;
      return new Response('<title>Just a moment...</title>',{status});
    }});
    await writeFile(options.lock + '.blocked','既有官方來源 HTTP 403\n');
    await assert.rejects(run(),/已擋下/);
    assert.equal(requests,1);
    assert.match(await readFile(options.lock + '.blocked','utf8'),/^既有官方來源 HTTP 403\nscoreboard:nhl:.*已擋下/);
    await writeFile(options.lock + '.finished',String(Date.now() - 5000));
    await assert.rejects(run(),/已暫停連線/);
    assert.equal(requests,1);
    assert.equal(await readFile(options.oddsFile,'utf8'),'{}\n');
  }
});

test('已保存的官網足球快照優先於較新的戰情室快照',async t => {
  const options = await setup(t);
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-06T13:00:00Z')});
  const football = game('401879209','2026-12-06T16:30:00.000Z',
    {id:'359',key:'arsenal'},{id:'367',key:'tottenham hotspur'});
  await writeFile(join(options.dataDir,'today.json'),JSON.stringify({
    date:boxDate,leagues:[{id:'eng.1',games:[football]}]
  }));
  const prior = {
    eventId:football.espnId,kickoffUTC:football.start,lotteryEventId:'1015',
    matchedHomeId:football.home.id,matchedAwayId:football.away.id,
    officialTeams:{away:'兵工廠',home:'托特納姆熱刺'},capturedAt:'2026-12-06T12:00:00.000Z',
    source:LOTTERY,sourcePage:LOTTERY,markets:[{play:'讓分',threshold:0.5,odds:[{choice:'主勝',price:1.8}]}]
  };
  await writeFile(options.oddsFile,JSON.stringify({[football.espnId]:prior}));
  const entries = new Map([
    ['/events?sport=football','football-list'],
    ['/events/football/2026-12-07/jbot-ftb-2026-12-07-1015','football-event']
  ]);
  const capture = await captureLotteryLines({...options,date:boxDate,sports:['football'],source:'scoreboard',maxRequests:2,
    fetcher:async url => {
      const {origin,pathname,search} = new URL(url);
      assert.equal(origin,SCOREBOARD);
      const name = entries.get(pathname + search);
      assert.ok(name,url);
      return new Response(await boxFixture(name));
    }
  });
  assert.equal(capture.games.football,1);
  assert.deepEqual((await loadOddsSnapshots(options.oddsFile))[football.espnId],prior);
});

test('官網足球快照只在比既有戰情室更新時才覆寫', async t => {
  const options = await setup(t);
  const first = await captureLotteryLines({
    ...options, sports:['football'],
    input:{schema:1,football:{status:200,capturedAt,payload:{data:[soccerEvent]}}},
    fetcher:() => assert.fail('匯入時應為離線')
  });
  assert.equal(first.games.football,1);
  const official = (await loadOddsSnapshots(options.oddsFile))[soccer.espnId];
  assert.equal(official.source,LOTTERY);

  const scoreboardNewer = {
    ...official,
    capturedAt:'2025-12-02T13:30:00.000Z',
    source:SCOREBOARD,
    sourcePage:SCOREBOARD + '/events/football/2025-12-03/example-1189',
    officialTeams:{home:'較新主隊',away:'較新客隊'}
  };
  await writeFile(options.oddsFile,JSON.stringify({[soccer.espnId]:scoreboardNewer}) + '\n');
  await captureLotteryLines({
    ...options, sports:['football'],
    input:{schema:1,football:{status:200,capturedAt,payload:{data:[soccerEvent]}}},
    fetcher:() => assert.fail('匯入時應為離線')
  });
  const kept = (await loadOddsSnapshots(options.oddsFile))[soccer.espnId];
  assert.equal(kept.source,SCOREBOARD);
  assert.equal(kept.capturedAt,scoreboardNewer.capturedAt);
  assert.deepEqual(kept.officialTeams,scoreboardNewer.officialTeams);

  const scoreboardOlder = {...scoreboardNewer,capturedAt:'2025-12-02T12:00:00.000Z'};
  await writeFile(options.oddsFile,JSON.stringify({[soccer.espnId]:scoreboardOlder}) + '\n');
  await captureLotteryLines({
    ...options, sports:['football'],
    input:{schema:1,football:{status:200,capturedAt,payload:{data:[soccerEvent]}}},
    fetcher:() => assert.fail('匯入時應為離線')
  });
  const replaced = (await loadOddsSnapshots(options.oddsFile))[soccer.espnId];
  assert.equal(replaced.source,LOTTERY);
  assert.equal(replaced.capturedAt,capturedAt);
  assert.deepEqual(replaced.officialTeams,official.officialTeams);
});

test('同來源的較舊足球快照保留已存盤口',async t => {
  const options = await setup(t);
  const importFootball = time => captureLotteryLines({
    ...options,sports:['football'],input:{schema:1,football:{...input.football,capturedAt:time}},
    fetcher:() => assert.fail('匯入時應為離線')
  });
  await importFootball(capturedAt);
  const prior = (await loadOddsSnapshots(options.oddsFile))[soccer.espnId];
  assert.equal(prior.capturedAt,capturedAt);

  await importFootball('2025-12-02T12:00:00.000Z');
  assert.deepEqual((await loadOddsSnapshots(options.oddsFile))[soccer.espnId],prior);
});
